/**
 * GRIPTAPE: OPERATION KICKFLIP — Freedom Run skyway descent.
 *
 * A dedicated, procedurally dressed downhill action course: a full descending
 * ring high above Marisol Bay (radius 155 m, 32 sloping deck segments, 6.7 deg
 * grade). The track geometry + colliders are built once and reused; each lap
 * re-seeds the gate sequence/kind pattern via generateFreedomCourse() with
 * rising difficulty. No world landmarks or water rails sit in the ride lane.
 */
import * as THREE from 'three';
import type { ColliderSpec, Vec3 } from '../contracts';
import type { FreedomSegmentKind } from './modes';
import { generateFreedomCourse } from './modes';

export const FREEDOM_RUN_TRACK_RADIUS = 155;
export const FREEDOM_RUN_SEGMENTS = 32;
export const FREEDOM_RUN_SLOPE = 0.12; // drop / run (about 6.7 degrees)
export const FREEDOM_RUN_START_HEIGHT = 170;
export const FREEDOM_RUN_TRACK_WIDTH = 15;
export const FREEDOM_RUN_GATE_RADIUS = 2.35;

const START_ANGLE = Math.PI / 2; // south edge (0, +R), heading west (-X)
const DTHETA = (Math.PI * 2) / FREEDOM_RUN_SEGMENTS;
const WALL_HEIGHT = 0.8;
const WALL_THICKNESS = 0.24;
const DECK_THICKNESS = 0.5;

export interface FreedomRunGate {
  index: number;
  mesh: THREE.Mesh;
  position: Vec3;
  radius: number;
  kind: FreedomSegmentKind;
  collected: boolean;
}

export interface FreedomRunStartPose {
  position: Vec3;
  yaw: number;
}

interface BuiltDeck {
  physics: { addCollider(spec: ColliderSpec): string };
}

function centerline(theta: number): Vec3 {
  return {
    x: Math.cos(theta) * FREEDOM_RUN_TRACK_RADIUS,
    y: FREEDOM_RUN_START_HEIGHT - FREEDOM_RUN_SLOPE * FREEDOM_RUN_TRACK_RADIUS * (theta - START_ANGLE),
    z: Math.sin(theta) * FREEDOM_RUN_TRACK_RADIUS,
  };
}

function tangent(theta: number): Vec3 {
  // d/dtheta of (cos, sin) -> (-sin, cos), normalized in xz
  return { x: -Math.sin(theta), y: 0, z: Math.cos(theta) };
}

/** Right/up/back basis for a segment running from thetaA to thetaB. */
function segmentBasis(thetaA: number, thetaB: number): {
  mid: Vec3;
  forward: Vec3;
  right: Vec3;
  up: Vec3;
  quat: THREE.Quaternion;
  chordLength: number;
} {
  const a = centerline(thetaA);
  const b = centerline(thetaB);
  const f = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
  const chordLength = f.length();
  f.normalize();
  const upWorld = new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(f, upWorld);
  if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
  right.normalize();
  const up = new THREE.Vector3().crossVectors(right, f).normalize();
  const back = f.clone().multiplyScalar(-1);
  const mat = new THREE.Matrix4().makeBasis(right, up, back);
  const quat = new THREE.Quaternion().setFromRotationMatrix(mat);
  return {
    mid: { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5, z: (a.z + b.z) * 0.5 },
    forward: { x: f.x, y: f.y, z: f.z },
    right: { x: right.x, y: right.y, z: right.z },
    up: { x: up.x, y: up.y, z: up.z },
    quat,
    chordLength,
  };
}

function yawForTangent(theta: number): number {
  const t = tangent(theta);
  // Controller forward = (-sin(yaw), 0, -cos(yaw)).
  return Math.atan2(-t.x, -t.z);
}

export class FreedomRunCourse {
  readonly root: THREE.Group;
  private readonly staticGroup: THREE.Group;
  private readonly dynamicGroup: THREE.Group;
  private readonly scene: THREE.Scene | null;
  private readonly built: BuiltDeck | null;
  private gates: FreedomRunGate[] = [];
  private time = 0;
  private seed = 1;
  private difficulty = 0;
  private lapSegments: { kind: FreedomSegmentKind; offsetX: number }[] = [];
  private builtFlag = false;

  // Shared materials / geometries (owned for the lifetime of the course).
  private readonly deckMatA = new THREE.MeshStandardMaterial({ color: 0x9a6439, roughness: 0.72, metalness: 0.04 });
  private readonly deckMatB = new THREE.MeshStandardMaterial({ color: 0x8a562f, roughness: 0.74, metalness: 0.04 });
  private readonly wallMat = new THREE.MeshStandardMaterial({ color: 0x1f8a8c, roughness: 0.5, metalness: 0.2 });
  private readonly wallAccent = new THREE.MeshStandardMaterial({ color: 0xe5613f, roughness: 0.5, metalness: 0.15 });
  private readonly stripeMat = new THREE.MeshStandardMaterial({ color: 0xf2b33d, roughness: 0.5, metalness: 0.15, emissive: 0x3a2400, emissiveIntensity: 0.4 });
  private readonly gateMaterials = new Map<string, THREE.MeshStandardMaterial>();

  constructor(scene?: THREE.Scene) {
    this.scene = scene ?? null;
    this.root = new THREE.Group();
    this.root.name = 'freedom-run-course';
    this.root.visible = false;
    this.staticGroup = new THREE.Group();
    this.staticGroup.name = 'freedom-run-deck';
    this.dynamicGroup = new THREE.Group();
    this.dynamicGroup.name = 'freedom-run-gates';
    this.root.add(this.staticGroup, this.dynamicGroup);
    if (this.scene) this.scene.add(this.root);
    this.built = null;
  }

  /** Builds visuals + colliders once. Safe to call repeatedly. */
  ensureBuilt(physics: { addCollider(spec: ColliderSpec): string }): void {
    if (this.builtFlag) return;
    this.builtFlag = true;
    void this.built; // reserved for future dynamic rebuilds

    const deckGeo = new THREE.BoxGeometry(1, 1, 1);
    const up = new THREE.Vector3();
    for (let i = 0; i < FREEDOM_RUN_SEGMENTS; i++) {
      const thetaA = START_ANGLE + i * DTHETA;
      const thetaB = thetaA + DTHETA;
      const basis = segmentBasis(thetaA, thetaB);
      const q = basis.quat;
      up.set(basis.up.x, basis.up.y, basis.up.z);
      const length = Math.max(basis.chordLength + 0.9, 2);

      // Deck slab: top surface passes through the centerline.
      const center = new THREE.Vector3(basis.mid.x, basis.mid.y, basis.mid.z).addScaledVector(up, -DECK_THICKNESS * 0.5);
      const deckMat = i % 2 === 0 ? this.deckMatA : this.deckMatB;
      const deck = new THREE.Mesh(deckGeo, deckMat);
      deck.scale.set(FREEDOM_RUN_TRACK_WIDTH, DECK_THICKNESS, length);
      deck.position.copy(center);
      deck.quaternion.copy(q);
      deck.name = `freedom-deck-${i}`;
      deck.receiveShadow = false;
      this.staticGroup.add(deck);

      // Painted chevron/edge accents slightly above the deck (visual only).
      for (const side of [-1, 1]) {
        const edge = new THREE.Mesh(deckGeo, this.stripeMat);
        edge.scale.set(0.55, 0.05, length - 0.2);
        const p = center.clone().addScaledVector(up, DECK_THICKNESS * 0.5 + 0.025);
        const right = new THREE.Vector3(basis.right.x, basis.right.y, basis.right.z);
        p.addScaledVector(right, side * (FREEDOM_RUN_TRACK_WIDTH * 0.5 - 0.45));
        edge.position.copy(p);
        edge.quaternion.copy(q);
        this.staticGroup.add(edge);
      }

      // Collider for the deck.
      physics.addCollider({
        id: `freedom-run-deck-${i}`,
        shape: 'cuboid',
        surface: 'wood',
        position: { x: center.x, y: center.y, z: center.z },
        rotation: { x: q.x, y: q.y, z: q.z, w: q.w },
        halfExtents: { x: FREEDOM_RUN_TRACK_WIDTH * 0.5, y: DECK_THICKNESS * 0.5, z: length * 0.5 },
        tag: 'freedom-run',
        friction: 0.92,
        restitution: 0.02,
      });

      // Side guard walls: well outside the 15 m lane, both visual + collider.
      for (const side of [-1, 1]) {
        const wallMat = side < 0 ? this.wallMat : this.wallAccent;
        const wallCenter = center.clone().addScaledVector(up, DECK_THICKNESS * 0.5 + WALL_HEIGHT * 0.5);
        const right = new THREE.Vector3(basis.right.x, basis.right.y, basis.right.z);
        wallCenter.addScaledVector(right, side * (FREEDOM_RUN_TRACK_WIDTH * 0.5 + WALL_THICKNESS * 0.5));
        const wall = new THREE.Mesh(deckGeo, wallMat);
        wall.scale.set(WALL_THICKNESS, WALL_HEIGHT, length);
        wall.position.copy(wallCenter);
        wall.quaternion.copy(q);
        this.staticGroup.add(wall);

        physics.addCollider({
          id: `freedom-run-wall-${i}-${side < 0 ? 'l' : 'r'}`,
          shape: 'cuboid',
          surface: 'metal',
          position: { x: wallCenter.x, y: wallCenter.y, z: wallCenter.z },
          rotation: { x: q.x, y: q.y, z: q.z, w: q.w },
          halfExtents: { x: WALL_THICKNESS * 0.5, y: WALL_HEIGHT * 0.5, z: length * 0.5 },
          tag: 'freedom-run',
          friction: 0.5,
          restitution: 0.1,
        });
      }
    }

    // A simple start/finish arch made of shared primitives (visual only).
    const startBasis = segmentBasis(START_ANGLE + 0.015, START_ANGLE + 0.03);
    const archMat = new THREE.MeshStandardMaterial({ color: 0xffce55, emissive: 0xff8a1f, emissiveIntensity: 0.9, roughness: 0.35 });
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.32, 4.4, 0.32), archMat);
      post.position.set(
        startBasis.mid.x + startBasis.right.x * side * (FREEDOM_RUN_TRACK_WIDTH * 0.5 + 0.4),
        startBasis.mid.y + 2.2,
        startBasis.mid.z + startBasis.right.z * side * (FREEDOM_RUN_TRACK_WIDTH * 0.5 + 0.4),
      );
      this.staticGroup.add(post);
    }
    const cross = new THREE.Mesh(new THREE.BoxGeometry(FREEDOM_RUN_TRACK_WIDTH + 1.2, 0.55, 0.4), archMat);
    cross.position.set(startBasis.mid.x, startBasis.mid.y + 4.35, startBasis.mid.z);
    cross.quaternion.copy(startBasis.quat);
    this.staticGroup.add(cross);
  }

  /** Re-seeds the gate sequence for a lap. Call after ensureBuilt(). */
  configureLap(seed: number, difficulty: number): FreedomRunGate[] {
    this.seed = Number.isFinite(seed) ? seed >>> 0 : 1;
    this.difficulty = Math.max(0, Math.min(1, Number.isFinite(difficulty) ? difficulty : 0));
    // Clear previous dynamic gates.
    while (this.dynamicGroup.children.length > 0) {
      const child = this.dynamicGroup.children.pop();
      if (child) this.dynamicGroup.remove(child);
    }
    this.gates = [];

    const generated = generateFreedomCourse(this.seed, this.difficulty, { segments: FREEDOM_RUN_SEGMENTS });
    const segments = generated.segments ?? [];
    this.lapSegments = segments.map((s) => ({ kind: s.kind, offsetX: s.offsetX }));
    for (let i = 0; i < FREEDOM_RUN_SEGMENTS; i++) {
      const seg = segments[i % Math.max(1, segments.length)];
      const kind: FreedomSegmentKind = seg?.kind ?? 'cruise';
      const thetaMid = START_ANGLE + (i + 0.5) * DTHETA;
      const basis = segmentBasis(START_ANGLE + i * DTHETA, START_ANGLE + (i + 1) * DTHETA);
      const mid = centerline(thetaMid);
      const right = new THREE.Vector3(basis.right.x, basis.right.y, basis.right.z);
      const up = new THREE.Vector3(basis.up.x, basis.up.y, basis.up.z);
      // Lateral placements stay inside the 15 m lane with margin.
      const rawOffset = seg?.offsetX ?? 0;
      const offset = Math.max(-3.6, Math.min(3.6, rawOffset * 0.35));
      const gatePos = new THREE.Vector3(mid.x, mid.y, mid.z)
        .addScaledVector(right, offset)
        .addScaledVector(up, 2.1);
      const mat = this.materialForKind(kind);
      const radius = FREEDOM_RUN_GATE_RADIUS;
      const mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.16, 8, 28), mat);
      mesh.position.copy(gatePos);
      mesh.quaternion.copy(basis.quat);
      mesh.name = `freedom-gate-${i}`;
      mesh.userData.kind = kind;
      this.dynamicGroup.add(mesh);
      this.gates.push({
        index: i,
        mesh,
        position: { x: gatePos.x, y: gatePos.y, z: gatePos.z },
        radius,
        kind,
        collected: false,
      });
    }
    return this.gates;
  }

  private materialForKind(kind: FreedomSegmentKind): THREE.MeshStandardMaterial {
    const colorByKind: Record<FreedomSegmentKind, number> = {
      cruise: 0xf2b33d,
      ramp: 0xffd166,
      rail: 0x4cc9f0,
      gap: 0xe5613f,
      bank: 0x9d7bff,
      funbox: 0xf472b6,
      hazard: 0xff6b3d,
      boost: 0x39d98a,
    };
    const color = colorByKind[kind] ?? 0xf2b33d;
    const key = `${kind}:${color}`;
    let mat = this.gateMaterials.get(key);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 1.45,
        roughness: 0.32,
        metalness: 0.35,
      });
      this.gateMaterials.set(key, mat);
    }
    return mat;
  }

  getGates(): FreedomRunGate[] {
    return this.gates;
  }

  markCollected(gate: FreedomRunGate): void {
    if (gate.collected) return;
    gate.collected = true;
    gate.mesh.visible = false;
  }

  getStartPose(): FreedomRunStartPose {
    const theta = START_ANGLE + 0.035;
    const p = centerline(theta);
    return {
      position: { x: p.x, y: p.y + 0.06, z: p.z },
      yaw: yawForTangent(theta),
    };
  }

  getEndPoint(): Vec3 {
    const theta = START_ANGLE + Math.PI * 2 - 0.055;
    const p = centerline(theta);
    return { x: p.x, y: p.y + 0.06, z: p.z };
  }

  getFinishLine(): { position: Vec3; right: Vec3; forward: Vec3 } {
    const theta = START_ANGLE + Math.PI * 2 - 0.055;
    const p = centerline(theta);
    const b = segmentBasis(theta - 0.01, theta + 0.01);
    return { position: p, right: b.right, forward: b.forward };
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  isVisible(): boolean {
    return this.root.visible;
  }

  getLapInfo(): { seed: number; difficulty: number; segmentKinds: string[] } {
    return { seed: this.seed, difficulty: this.difficulty, segmentKinds: this.lapSegments.map((s) => s.kind) };
  }

  update(dt: number): void {
    this.time += Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
    for (const gate of this.gates) {
      if (gate.collected || !gate.mesh.visible) continue;
      const pulse = 1 + 0.045 * Math.sin(this.time * 3.4 + gate.index * 0.7);
      gate.mesh.scale.setScalar(pulse);
      // Spin the ring slowly around its local view axis for a little life.
      gate.mesh.rotateZ(0.006);
    }
  }

  dispose(): void {
    while (this.dynamicGroup.children.length > 0) {
      const child = this.dynamicGroup.children.pop() as THREE.Mesh | undefined;
      if (child) {
        child.geometry?.dispose?.();
        this.dynamicGroup.remove(child);
      }
    }
    this.gates = [];
    this.staticGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry?.dispose?.();
    });
    this.staticGroup.clear();
    this.deckMatA.dispose();
    this.deckMatB.dispose();
    this.wallMat.dispose();
    this.wallAccent.dispose();
    this.stripeMat.dispose();
    for (const m of this.gateMaterials.values()) m.dispose();
    this.gateMaterials.clear();
    this.root.parent?.remove(this.root);
  }
}
