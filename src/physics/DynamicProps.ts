/**
 * GRIPTAPE — lightweight emergent street-prop physics.
 *
 * ARC Raiders-inspired "the world is physical" layer adapted to a browser
 * skate game: traffic cones, energy-drink cans and cardboard boxes are real
 * simulated bodies the skater can plow through. They translate, bounce, roll,
 * tumble with angular momentum, settle from ground friction and knock each
 * other over (bowling-pin cascades).
 *
 * Deliberately self-contained (no Rapier dynamic bodies): static world queries
 * stay untouched and cheap, while this deterministic mini rigid-body solver
 * runs only for awake props at the fixed 120 Hz step. Rendering uses one
 * InstancedMesh per prop kind (3 draw calls total) with merged vertex colours.
 */
import * as THREE from 'three';
import type { PhysicsQuery, PlayerState, Vec3 } from '../contracts';

export type DynamicPropKind = 'cone' | 'can' | 'box';

export interface DynamicPropSpec {
  kind: DynamicPropKind;
  x: number;
  z: number;
  /** Optional floor height override; default probes the static world. */
  y?: number;
  yaw?: number;
}

export interface DynamicPropHit {
  kind: DynamicPropKind;
  position: Vec3;
  speed: number;
}

export interface DynamicPropsOptions {
  physics: PhysicsQuery;
  specs?: readonly DynamicPropSpec[];
  onHit?: (hit: DynamicPropHit) => void;
  /** Skip static-world validation (tests with synthetic specs). */
  skipValidation?: boolean;
}

export interface DynamicPropSnapshot {
  id: string;
  kind: DynamicPropKind;
  position: Vec3;
  velocity: Vec3;
  quaternion: { x: number; y: number; z: number; w: number };
  awake: boolean;
}

interface PropDef {
  radius: number;
  halfHeight: number;
  mass: number;
  friction: number;
  restitution: number;
  rollCoupling: number;
}

const DEFS: Record<DynamicPropKind, PropDef> = {
  cone: { radius: 0.18, halfHeight: 0.28, mass: 1.8, friction: 3.4, restitution: 0.34, rollCoupling: 0.5 },
  can: { radius: 0.046, halfHeight: 0.07, mass: 0.08, friction: 0.8, restitution: 0.42, rollCoupling: 1.1 },
  box: { radius: 0.19, halfHeight: 0.17, mass: 2.6, friction: 4.2, restitution: 0.14, rollCoupling: 0.22 },
};

const GRAVITY = 16.5;

interface PropBody {
  id: string;
  kind: DynamicPropKind;
  def: PropDef;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  quat: THREE.Quaternion;
  angVel: THREE.Vector3;
  spawnPos: THREE.Vector3;
  spawnQuat: THREE.Quaternion;
  groundY: number;
  awake: boolean;
  sleepTimer: number;
  hitCooldown: number;
  instanceIndex: number;
  bounceCount: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function hash01(value: number): number {
  const s = Math.sin(value * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Deterministic street dressing across Marisol Bay. Every candidate is validated
 * against the static physics world on construction (flat ground, no overlap),
 * so hazards/props are dropped automatically if a district layout changes.
 */
export function defaultStreetPropSpecs(): DynamicPropSpec[] {
  const specs: DynamicPropSpec[] = [];
  const add = (kind: DynamicPropKind, x: number, z: number, yaw = 0): void => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    specs.push({ kind, x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, yaw });
  };

  // --- Embarcadero Plaza (center 0,0) --------------------------------------
  // Ring of cones around the Sunburst Fountain rain garden.
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + 0.18;
    add('cone', -9 + Math.cos(a) * 7.15, -5 + Math.sin(a) * 7.15, a);
  }
  // Cans near the spawn (right side of the opening line) for an instant kick.
  for (const [dx, dz] of [
    [3.2, 22.4], [3.62, 21.92], [2.95, 21.7], [3.86, 22.72], [3.45, 23.18],
  ] as const) add('can', dx, dz, dx * 1.7);
  // A couple of cones and boxes on the mid-plaza promenade.
  add('cone', 5.8, 15.2, 0.4);
  add('cone', 6.85, 14.5, 1.1);
  add('box', 12.2, 16.1, 0.3);
  add('box', 13.05, 16.65, -0.25);
  add('cone', -15.5, 14.2, 0.6);

  // --- Tidewater Skatepark (center -108,0) ---------------------------------
  // Cones marking the perimeter of the funbox at world (-110, 5).
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.35;
    add('cone', -110 + Math.cos(a) * 4.7, 5 + Math.sin(a) * 4.1, a);
  }
  for (const [dx, dz] of [[8.2, 8.1], [8.65, 8.55], [7.8, 8.7], [8.45, 7.65]] as const) {
    add('can', -108 + dx, dz, dx);
  }
  add('box', -97.5, 12.4, 0.2);
  add('box', -96.6, 11.9, -0.4);
  add('cone', -118.2, 9.8, 0.5);
  add('cone', -119.1, 10.6, 1.3);

  // --- Dockyard Works (center 108,14) --------------------------------------
  for (const [dx, dz] of [[8.0, 5.5], [9.2, 4.7], [7.0, 6.4], [10.3, 6.1]] as const) {
    add('cone', 108 + dx, 14 + dz, dx * 0.3);
  }
  add('box', 114.4, 12.2, 0.15);
  add('box', 115.3, 11.8, -0.35);
  for (const [dx, dz] of [[11.0, 1.8], [11.45, 1.35], [10.7, 1.25], [11.3, 2.2]] as const) {
    add('can', 108 + dx, 14 + dz, dx);
  }
  add('cone', 100.4, 21.6, 0.8);

  // --- Marigold Street (center 0,-104) --------------------------------------
  add('box', -7.2, -92.0, 0.2);
  add('box', -8.0, -92.55, -0.3);
  add('box', -7.55, -91.3, 0.55);
  for (const [dx, dz] of [[6.1, 10.2], [6.5, 9.75], [5.7, 9.85], [6.8, 10.55]] as const) {
    add('can', dx, -104 + dz, dx);
  }
  add('cone', 8.0, -96.8, 0.4);
  add('cone', 9.1, -97.4, 1.0);

  // --- Coral Bay Boardwalk (center 0,104) ------------------------------------
  add('cone', 5.0, 111.1, 0.3);
  add('cone', 6.15, 111.55, 0.9);
  add('cone', -5.6, 118.2, 0.2);
  for (const [dx, dz] of [[-3.2, 14.2], [-3.6, 13.8], [-2.8, 13.85], [-3.45, 14.65]] as const) {
    add('can', dx, 104 + dz, dx);
  }
  add('box', 8.1, 119.2, 0.15);
  add('box', 8.95, 119.6, -0.2);

  return specs;
}

interface ColorPart {
  geometry: THREE.BufferGeometry;
  color: number;
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  sx?: number;
  sy?: number;
  sz?: number;
}

const _c = new THREE.Color();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

/** Merge simple primitives into one vertex-coloured BufferGeometry. */
function mergeColoredParts(parts: readonly ColorPart[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  for (const part of parts) {
    const g = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
    _p.set(part.x ?? 0, part.y ?? 0, part.z ?? 0);
    _e.set(part.rx ?? 0, part.ry ?? 0, part.rz ?? 0);
    _q.setFromEuler(_e);
    _s.set(part.sx ?? 1, part.sy ?? 1, part.sz ?? 1);
    _m.compose(_p, _q, _s);
    g.applyMatrix4(_m);
    const pos = g.getAttribute('position');
    const norm = g.getAttribute('normal');
    _c.setHex(part.color);
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      if (norm) normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
      else normals.push(0, 1, 0);
      colors.push(_c.r, _c.g, _c.b);
    }
    g.dispose();
    part.geometry.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  merged.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  merged.computeBoundingSphere();
  return merged;
}

function buildConeGeometry(): THREE.BufferGeometry {
  return mergeColoredParts([
    // Rubber base plate
    { geometry: new THREE.BoxGeometry(0.38, 0.05, 0.38), color: 0x2c2725, y: -0.255 },
    { geometry: new THREE.BoxGeometry(0.3, 0.052, 0.3), color: 0xe25a25, y: -0.252 },
    // Orange cone body
    { geometry: new THREE.ConeGeometry(0.16, 0.5, 10, 1), color: 0xf26a2e, y: 0.0 },
    // Reflective white band
    { geometry: new THREE.CylinderGeometry(0.074, 0.1, 0.095, 10, 1), color: 0xf4efe2, y: 0.025 },
  ]);
}

function buildCanGeometry(): THREE.BufferGeometry {
  return mergeColoredParts([
    { geometry: new THREE.CylinderGeometry(0.043, 0.043, 0.13, 10, 1), color: 0xc4352e },
    { geometry: new THREE.CylinderGeometry(0.0435, 0.0435, 0.032, 10, 1), color: 0xf1e8d6, y: 0.005 },
    { geometry: new THREE.CylinderGeometry(0.044, 0.044, 0.008, 10, 1), color: 0xcfd5d9, y: 0.066 },
    { geometry: new THREE.CylinderGeometry(0.044, 0.044, 0.008, 10, 1), color: 0xb9c0c4, y: -0.066 },
  ]);
}

function buildBoxGeometry(): THREE.BufferGeometry {
  return mergeColoredParts([
    { geometry: new THREE.BoxGeometry(0.38, 0.3, 0.34), color: 0xb98652 },
    { geometry: new THREE.BoxGeometry(0.085, 0.303, 0.343), color: 0xdcc79d },
    { geometry: new THREE.BoxGeometry(0.382, 0.08, 0.085), color: 0xe6d3ad, y: 0.155, z: 0.165 },
  ]);
}

export class DynamicProps {
  readonly group = new THREE.Group();
  private readonly props: PropBody[] = [];
  private readonly physics: PhysicsQuery;
  private readonly onHit?: (hit: DynamicPropHit) => void;
  private readonly meshes: Partial<Record<DynamicPropKind, THREE.InstancedMesh>> = {};
  private readonly dummy = new THREE.Object3D();
  private dirty = true;
  private disposables: Array<{ dispose(): void }> = [];

  constructor(options: DynamicPropsOptions) {
    this.physics = options.physics;
    this.onHit = options.onHit;
    this.group.name = 'dynamicProps';
    this.group.matrixAutoUpdate = false;

    const rawSpecs = options.specs ?? defaultStreetPropSpecs();
    const specs = options.skipValidation ? rawSpecs.slice() : rawSpecs.filter((s) => this.isValidSpot(s));

    // Group by kind to create one InstancedMesh per kind.
    const counts: Record<DynamicPropKind, number> = { cone: 0, can: 0, box: 0 };
    const placed: Array<{ spec: DynamicPropSpec; index: number; groundY: number }> = [];
    for (const spec of specs) {
      if (!(spec.kind in DEFS)) continue;
      const groundY = this.resolveGroundY(spec);
      if (groundY === null) continue;
      const index = counts[spec.kind]++;
      placed.push({ spec, index, groundY });
    }

    const builders: Record<DynamicPropKind, () => THREE.BufferGeometry> = {
      cone: buildConeGeometry,
      can: buildCanGeometry,
      box: buildBoxGeometry,
    };
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.74,
      metalness: 0.1,
    });
    this.disposables.push(material);
    for (const kind of ['cone', 'can', 'box'] as DynamicPropKind[]) {
      const count = counts[kind];
      if (count <= 0) continue;
      const geometry = builders[kind]();
      this.disposables.push(geometry);
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.name = `dynamicProps:${kind}`;
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.meshes[kind] = mesh;
      this.group.add(mesh);
    }

    for (const { spec, index, groundY } of placed) {
      const kind = spec.kind;
      const def = DEFS[kind];
      const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), spec.yaw ?? 0);
      const pos = new THREE.Vector3(spec.x, groundY + def.halfHeight, spec.z);
      this.props.push({
        id: `${kind}:${index}`,
        kind,
        def,
        pos,
        vel: new THREE.Vector3(),
        quat,
        angVel: new THREE.Vector3(),
        spawnPos: pos.clone(),
        spawnQuat: quat.clone(),
        groundY,
        awake: false,
        sleepTimer: 0,
        hitCooldown: 0,
        instanceIndex: index,
        bounceCount: 0,
      });
    }
    this.updateVisuals();
  }

  /** Number of simulated street props (after static-world validation). */
  get count(): number {
    return this.props.length;
  }

  /** Debug/testing snapshot (allocates). */
  getSnapshots(): DynamicPropSnapshot[] {
    return this.props.map((p) => ({
      id: p.id,
      kind: p.kind,
      position: { x: p.pos.x, y: p.pos.y, z: p.pos.z },
      velocity: { x: p.vel.x, y: p.vel.y, z: p.vel.z },
      quaternion: { x: p.quat.x, y: p.quat.y, z: p.quat.z, w: p.quat.w },
      awake: p.awake,
    }));
  }

  /** Restore every prop to its authored spawn pose. */
  reset(): void {
    for (const p of this.props) {
      p.pos.copy(p.spawnPos);
      p.vel.set(0, 0, 0);
      p.quat.copy(p.spawnQuat);
      p.angVel.set(0, 0, 0);
      p.awake = false;
      p.sleepTimer = 0;
      p.hitCooldown = 0;
      p.bounceCount = 0;
    }
    this.dirty = true;
    this.updateVisuals();
  }

  private resolveGroundY(spec: DynamicPropSpec): number | null {
    if (spec.y !== undefined && Number.isFinite(spec.y)) return spec.y;
    try {
      const hit = this.physics.raycast({ x: spec.x, y: 1.6, z: spec.z }, { x: 0, y: -1, z: 0 }, 3.2);
      if (!hit) return null;
      const y = hit.point.y;
      // Default candidates only sit on near-flat street surfaces; reject roofs
      // and raised obstacles so props never float or block narrow ledges.
      if (!Number.isFinite(y) || y < -0.25 || y > 0.14) return null;
      return y;
    } catch {
      return null;
    }
  }

  private isValidSpot(spec: DynamicPropSpec): boolean {
    const groundY = this.resolveGroundY(spec);
    if (groundY === null) return false;
    try {
      const blocked = this.physics.overlapSphere({ x: spec.x, y: groundY + 0.42, z: spec.z }, 0.27);
      if (blocked) return false;
    } catch {
      return false;
    }
    return true;
  }

  /** Support height of the body's centre above the floor for its current orientation. */
  private supportHeight(p: PropBody): number {
    const q = p.quat;
    // World Y component of the local up axis after rotation.
    const upY = Math.min(1, Math.abs(1 - 2 * (q.x * q.x + q.z * q.z)));
    return p.def.radius + (p.def.halfHeight - p.def.radius) * upY;
  }

  /**
   * Advance all prop physics one fixed simulation step. `player` is the current
   * authoritative skater state (the skater acts as an unstoppable moving sphere).
   */
  step(dt: number, player: Readonly<PlayerState>): void {
    if (!(Number.isFinite(dt) && dt > 0)) return;
    const h = Math.min(dt, 1 / 30);
    const props = this.props;
    if (props.length === 0) return;

    // --- Skater contact -----------------------------------------------------
    const pvx = player.velocity?.x ?? 0;
    const pvy = player.velocity?.y ?? 0;
    const pvz = player.velocity?.z ?? 0;
    const px = player.position?.x ?? 0;
    const py = player.position?.y ?? 0;
    const pz = player.position?.z ?? 0;
    const playerSpeed = Math.hypot(pvx, pvz);
    const playerMode = player.mode;
    const skaterR = playerMode === 'bail' ? 0.58 : playerMode === 'grind' ? 0.34 : 0.44;
    const skaterTop = py + 0.95;
    const skaterBottom = py + 0.02;

    for (const prop of props) {
      if (prop.hitCooldown > 0) prop.hitCooldown = Math.max(0, prop.hitCooldown - h);
      const dx = prop.pos.x - px;
      const dz = prop.pos.z - pz;
      const distSq = dx * dx + dz * dz;
      const rSum = skaterR + prop.def.radius;
      if (distSq >= rSum * rSum) continue;
      if (prop.pos.y + prop.def.halfHeight < skaterBottom) continue;
      if (prop.pos.y - prop.def.halfHeight > skaterTop) continue;

      const dist = Math.sqrt(distSq);
      let nx: number;
      let nz: number;
      if (dist > 1e-4) {
        nx = dx / dist;
        nz = dz / dist;
      } else {
        const len = Math.hypot(pvx, pvz) || 1;
        nx = pvx / len;
        nz = pvz / len;
      }
      // Separate the prop from the skater so it never sits inside the board.
      const overlap = rSum - dist;
      prop.pos.x += nx * overlap;
      prop.pos.z += nz * overlap;

      if (prop.hitCooldown <= 0) {
        prop.awake = true;
        prop.sleepTimer = 0;
        prop.hitCooldown = 0.16;
        const massScale = clamp(1.55 / Math.sqrt(prop.def.mass + 0.25), 0.75, 2.2);
        const approach = Math.max(0, (pvx - prop.vel.x) * nx + (pvz - prop.vel.z) * nz);
        const shove = Math.max(0.65, approach * 0.95 + 0.45 + playerSpeed * 0.16) * massScale;
        prop.vel.x += nx * shove;
        prop.vel.z += nz * shove;
        const pop = clamp((0.35 + playerSpeed * 0.17 + Math.max(0, -pvy) * 0.12) * massScale, 0.35, 5.2);
        prop.vel.y = Math.max(prop.vel.y, pop);
        // Torque from an off-centre hit: tip/tumble around the axis perpendicular to the shove.
        const side = hash01(prop.pos.x * 3.7 + prop.pos.z * 5.3 + prop.pos.y) >= 0.5 ? 1 : -1;
        prop.angVel.x += nz * shove * (1.3 + side * 0.45);
        prop.angVel.z += -nx * shove * (1.3 - side * 0.45);
        prop.angVel.y += side * shove * 0.5;
        prop.bounceCount = 0;
        if (this.onHit && playerSpeed > 0.8) {
          this.onHit({
            kind: prop.kind,
            position: { x: prop.pos.x, y: prop.pos.y, z: prop.pos.z },
            speed: playerSpeed,
          });
        }
      } else {
        // While in continuous contact, carry the prop along at skater speed.
        prop.awake = true;
        const carry = Math.max(0.2, playerSpeed * 0.75);
        prop.vel.x = nx * carry + pvx * 0.25;
        prop.vel.z = nz * carry + pvz * 0.25;
      }
    }

    // --- Integrate awake bodies --------------------------------------------
    let anyAwake = false;
    for (const prop of props) {
      if (!prop.awake) continue;
      anyAwake = true;
      const def = prop.def;
      prop.vel.y -= GRAVITY * h;
      // Light air drag on horizontal speed.
      const airKeep = Math.exp(-0.12 * h);
      prop.vel.x *= airKeep;
      prop.vel.z *= airKeep;

      // Clamp extreme launch speeds (keeps props inside the city block).
      const hSpeed = Math.hypot(prop.vel.x, prop.vel.z);
      if (hSpeed > 24) {
        const k = 24 / hSpeed;
        prop.vel.x *= k;
        prop.vel.z *= k;
      }

      prop.pos.x += prop.vel.x * h;
      prop.pos.y += prop.vel.y * h;
      prop.pos.z += prop.vel.z * h;

      const floor = prop.groundY + this.supportHeight(prop);
      let grounded = false;
      if (prop.pos.y <= floor) {
        prop.pos.y = floor;
        grounded = true;
        if (prop.vel.y < 0) {
          const impact = -prop.vel.y;
          prop.vel.y = impact > 1.4 ? impact * def.restitution : 0;
        }
        // Surface friction.
        const fKeep = Math.exp(-def.friction * h);
        prop.vel.x *= fKeep;
        prop.vel.z *= fKeep;
        const aKeep = Math.exp(-def.friction * 1.15 * h);
        prop.angVel.x *= aKeep;
        prop.angVel.z *= aKeep;
        prop.angVel.y *= Math.exp(-3.2 * h);
        // Rolling coupling: rolling bodies convert translation to spin (cans roll far).
        const R = Math.max(0.05, def.radius);
        const targetAVx = (prop.vel.z / R) * def.rollCoupling;
        const targetAVz = (-prop.vel.x / R) * def.rollCoupling;
        const k = 1 - Math.exp(-7 * def.rollCoupling * h);
        prop.angVel.x += (targetAVx - prop.angVel.x) * k;
        prop.angVel.z += (targetAVz - prop.angVel.z) * k;
      } else {
        // Mild air angular damping.
        const keep = Math.exp(-0.25 * h);
        prop.angVel.multiplyScalar(keep);
      }

      // Integrate orientation: dq/dt = 0.5 * omega * q.
      const w = prop.angVel;
      const wLen = w.length();
      if (wLen > 26) w.multiplyScalar(26 / wLen);
      const q = prop.quat;
      const dqx = 0.5 * (w.x * q.w + w.y * q.z - w.z * q.y);
      const dqy = 0.5 * (w.y * q.w + w.z * q.x - w.x * q.z);
      const dqz = 0.5 * (w.z * q.w + w.x * q.y - w.y * q.x);
      const dqw = 0.5 * (-w.x * q.x - w.y * q.y - w.z * q.z);
      q.x += dqx * h;
      q.y += dqy * h;
      q.z += dqz * h;
      q.w += dqw * h;
      const ql = Math.hypot(q.x, q.y, q.z, q.w);
      if (ql > 1e-6 && Number.isFinite(ql)) {
        q.x /= ql; q.y /= ql; q.z /= ql; q.w /= ql;
      } else {
        q.set(0, 0, 0, 1);
      }

      // Sleep when settled on the ground.
      if (grounded && Math.hypot(prop.vel.x, prop.vel.y, prop.vel.z) < 0.14 && prop.angVel.length() < 0.55) {
        prop.sleepTimer += h;
        if (prop.sleepTimer > 0.35) {
          prop.awake = false;
          prop.vel.set(0, 0, 0);
          prop.angVel.set(0, 0, 0);
        }
      } else {
        prop.sleepTimer = 0;
      }
      this.dirty = true;
    }

    // --- Prop ↔ prop collisions (bowling-pin cascades) ----------------------
    if (!anyAwake) return;
    for (let i = 0; i < props.length; i++) {
      const a = props[i];
      for (let j = i + 1; j < props.length; j++) {
        const b = props[j];
        if (!a.awake && !b.awake) continue;
        if (Math.abs(a.pos.x - b.pos.x) > 1.2 || Math.abs(a.pos.z - b.pos.z) > 1.2) continue;
        if (Math.abs(a.pos.y - b.pos.y) > 0.6) continue;
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const distSq = dx * dx + dz * dz;
        const rSum = (a.def.radius + b.def.radius) * 0.92;
        if (distSq >= rSum * rSum || distSq < 1e-8) continue;
        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = rSum - dist;
        const invA = 1 / a.def.mass;
        const invB = 1 / b.def.mass;
        const invSum = invA + invB;
        a.pos.x -= nx * overlap * (invA / invSum);
        a.pos.z -= nz * overlap * (invA / invSum);
        b.pos.x += nx * overlap * (invB / invSum);
        b.pos.z += nz * overlap * (invB / invSum);

        const rvx = b.vel.x - a.vel.x;
        const rvz = b.vel.z - a.vel.z;
        const vn = rvx * nx + rvz * nz;
        if (vn < 0) {
          const restitution = 0.28;
          const impulse = (-(1 + restitution) * vn) / invSum;
          a.vel.x -= nx * impulse * invA;
          a.vel.z -= nz * impulse * invA;
          b.vel.x += nx * impulse * invB;
          b.vel.z += nz * impulse * invB;
          // A hit by a moving body wakes and tips the neighbour.
          if (Math.abs(impulse) > 0.012) {
            const tip = clamp(Math.abs(impulse) * 0.8, 0.3, 6);
            b.awake = true;
            a.awake = true;
            b.sleepTimer = 0;
            a.sleepTimer = 0;
            a.angVel.x += -nz * tip * invA * 0.06;
            a.angVel.z += nx * tip * invA * 0.06;
            b.angVel.x += nz * tip * invB * 0.06;
            b.angVel.z += -nx * tip * invB * 0.06;
            this.dirty = true;
          }
        }
      }
    }
  }

  /** Copy simulated transforms into the instanced meshes (call once per rendered frame). */
  updateVisuals(): void {
    if (!this.dirty && this.firstSyncDone) return;
    const dummy = this.dummy;
    for (const prop of this.props) {
      const mesh = this.meshes[prop.kind];
      if (!mesh) continue;
      dummy.position.copy(prop.pos);
      dummy.quaternion.copy(prop.quat);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(prop.instanceIndex, dummy.matrix);
    }
    for (const kind of ['cone', 'can', 'box'] as DynamicPropKind[]) {
      const mesh = this.meshes[kind];
      if (mesh) mesh.instanceMatrix.needsUpdate = true;
    }
    this.firstSyncDone = true;
    this.dirty = false;
  }
  private firstSyncDone = false;

  dispose(): void {
    for (const mesh of Object.values(this.meshes)) {
      if (mesh) {
        mesh.dispose();
        if (mesh.parent) mesh.parent.remove(mesh);
      }
    }
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
    this.group.clear();
    this.props.length = 0;
  }
}
