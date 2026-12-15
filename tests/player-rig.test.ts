import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  PlayerRig,
  DEFAULT_PLAYER_COLORS,
  solveTwoBoneIK,
  createIKResult,
  BOARD_GEOMETRY_INFO,
  DECK_BASE_TOP_Y,
  deckHalfWidth,
  deckTopSurfaceY,
  type RigDebugState,
} from '../src/player';
import type { BoardState, PhysicsQuery, PlayerState, Quat, Vec3 } from '../src/contracts';

it.each([0, 0.38, -0.55])('keeps the rendered wipeout clear of an elevated surface, grade %s', slope => {
  const normal = new THREE.Vector3(-slope, 1, 0).normalize();
  const ground = 6;
  const wall = 0.46;
  const world: PhysicsQuery = {
    overlapSphere: () => false, castSphere: () => null,
    raycast(origin, direction, limit) {
      if (slope === 0 && direction.x > 0) {
        const d = (wall - origin.x) / direction.x;
        if (d >= 0 && d <= limit) return { point: { ...origin, x: wall }, normal: { x: -1, y: 0, z: 0 }, distance: d, colliderId: 'wall', surface: 'concrete' };
      }
      const distance = origin.y - ground - origin.x * slope;
      if (direction.y !== -1 || distance < 0 || distance > limit) return null;
      return { point: { ...origin, y: origin.y - distance }, normal, distance, colliderId: 'ramp', surface: 'concrete' };
    },
  };
  const rig = new PlayerRig(world);
  rig.setFirstPerson(false);
  const player = makePlayer({ mode: 'bail', grounded: false, position: { x: 0, y: ground, z: 0 }, velocity: { x: 0, y: 0, z: -8 } });
  const board = makeBoard(player, { separated: true });
  const point = new THREE.Vector3();
  for (let frame = 0; frame < 30; frame++) {
    rig.update(1 / 30, player, board);
    const root = rig.group.getObjectByName('riderRoot')!;
    root.updateMatrixWorld(true);
    let lowest = Infinity, furthest = -Infinity;
    root.traverse(o => {
      if (!(o instanceof THREE.Mesh)) return;
      const vertices = o.geometry.attributes.position;
      for (let i = 0; i < vertices.count; i++) {
        point.fromBufferAttribute(vertices, i).applyMatrix4(o.matrixWorld);
        lowest = Math.min(lowest, point.y - ground - slope * point.x);
        furthest = Math.max(furthest, point.x);
      }
    });
    expect(lowest).toBeGreaterThanOrEqual(0);
    if (slope === 0) expect(furthest).toBeLessThanOrEqual(wall);
    if (frame > 24) expect(lowest).toBeLessThan(0.03);
  }
  rig.dispose();
});
import { BOARD } from '../src/config/tuning';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Terry sneaker ankle-pivot height above the sole (matches RiderBody ANKLE_H). */
const TERRY_ANKLE_H = 0.139;

function makePlayer(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    position: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    yaw: 0,
    forwardSpeed: 0,
    speed: 0,
    mode: 'ground',
    grounded: true,
    groundNormal: { x: 0, y: 1, z: 0 },
    surface: 'concrete',
    crouch: 0,
    jumpCharge: 0,
    airTime: 0,
    coyoteTime: 0,
    jumpBuffer: 0,
    landingCompression: 0,
    bailTimer: 0,
    switchStance: false,
    pushing: false,
    braking: false,
    sliding: false,
    balance: 0,
    balanceDanger: 0,
    grindTargetId: null,
    manualKind: 'none',
    distance: 0,
    stanceVisual: 'regular',
    ...overrides,
  };
}

function makeBoard(player: PlayerState, overrides: Partial<BoardState> = {}): BoardState {
  return {
    position: { x: player.position.x, y: player.position.y + 0.094, z: player.position.z },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    velocity: { x: 0, y: 0, z: 0 },
    flipAngle: 0,
    shoveAngle: 0,
    pitch: 0,
    roll: 0,
    activeTrickId: null,
    flipProgress: 0,
    shoveProgress: 0,
    grabAmount: 0,
    footFlick: 0,
    separated: false,
    ...overrides,
  };
}

function yawQuat(yaw: number): Quat {
  const h = yaw * 0.5;
  return { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) };
}

function quatMul(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

function axisAngleQuat(ax: number, ay: number, az: number, angle: number): Quat {
  const l = Math.hypot(ax, ay, az) || 1;
  const s = Math.sin(angle / 2);
  return { x: (ax / l) * s, y: (ay / l) * s, z: (az / l) * s, w: Math.cos(angle / 2) };
}

function finite3(v: Vec3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

function expectRigFinite(rig: PlayerRig): void {
  let count = 0;
  rig.group.updateMatrixWorld(true);
  rig.group.traverse((obj) => {
    count++;
    expect(Number.isFinite(obj.position.x) && Number.isFinite(obj.position.y) && Number.isFinite(obj.position.z)).toBe(true);
    expect(Number.isFinite(obj.quaternion.x) && Number.isFinite(obj.quaternion.y) && Number.isFinite(obj.quaternion.z) && Number.isFinite(obj.quaternion.w)).toBe(true);
    expect(Number.isFinite(obj.scale.x) && Number.isFinite(obj.scale.y) && Number.isFinite(obj.scale.z)).toBe(true);
    expect(obj.matrixWorld.elements.every((n) => Number.isFinite(n))).toBe(true);
  });
  expect(count).toBeGreaterThan(10);
  const dbg = rig.getDebugState();
  for (const list of [dbg.rider.hips, dbg.rider.knees, dbg.rider.ankles, dbg.rider.shoulders, dbg.rider.elbows, dbg.rider.wrists]) {
    for (const j of list) expect(finite3(j)).toBe(true);
  }
  expect(finite3(dbg.rider.torso)).toBe(true);
  expect(finite3(dbg.rider.head)).toBe(true);
  expect(finite3(dbg.boardPosition)).toBe(true);
}

function step(
  rig: PlayerRig,
  player: PlayerState,
  board: BoardState,
  seconds: number,
  dt = 1 / 60,
  onStep?: (t: number, player: PlayerState, board: BoardState) => void,
): void {
  const steps = Math.max(1, Math.round(seconds / dt));
  for (let i = 0; i < steps; i++) {
    const t = (i + 1) * dt;
    onStep?.(t, player, board);
    rig.update(dt, player, board, 0.5);
  }
}

function riderPointToWorld(rig: PlayerRig, local: Vec3, player: PlayerState): Vec3 {
  const r = rig.getDebugState().rider;
  const q = r.rootQuaternion;
  const p = r.rootPosition;
  const v = new THREE.Vector3(local.x, local.y, local.z).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w));
  return { x: p.x + v.x, y: p.y + v.y, z: p.z + v.z };
}

/** World-space ankle that should correspond to a board-local point. */
function boardPointWorld(board: BoardState, local: Vec3): Vec3 {
  const q = board.quaternion;
  const v = new THREE.Vector3(local.x, local.y, local.z).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w));
  return { x: board.position.x + v.x, y: board.position.y + v.y, z: board.position.z + v.z };
}

function eyeWorld(player: PlayerState, height = 1.66, forward = 0.06): THREE.Vector3 {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), player.yaw);
  const local = new THREE.Vector3(0, height, -forward).applyQuaternion(q);
  return new THREE.Vector3(player.position.x + local.x, player.position.y + local.y, player.position.z + local.z);
}

function makeFpCamera(player: PlayerState, pitch: number, lookYaw = 0, height = 1.66, forward = 0.06): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(95, 16 / 9, 0.045, 430);
  const eye = eyeWorld(player, height, forward);
  cam.position.copy(eye);
  cam.rotation.order = 'YXZ';
  cam.rotation.set(pitch, player.yaw + lookYaw, 0);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  return cam;
}

function isVisibleInHierarchy(obj: THREE.Object3D | null): boolean {
  let node: THREE.Object3D | null = obj;
  while (node) {
    if (!node.visible) return false;
    node = node.parent;
  }
  return true;
}

function firstVisibleHit(rig: PlayerRig, origin: THREE.Vector3, target: THREE.Vector3): THREE.Intersection | null {
  const dir = target.clone().sub(origin);
  const dist = dir.length();
  if (dist < 1e-6) return null;
  dir.multiplyScalar(1 / dist);
  const ray = new THREE.Raycaster(origin, dir, 0.001, dist + 0.25);
  const hits = ray.intersectObject(rig.group, true);
  for (const hit of hits) {
    if (isVisibleInHierarchy(hit.object)) return hit;
  }
  return null;
}

function ndcOf(cam: THREE.PerspectiveCamera, p: Vec3 | THREE.Vector3): THREE.Vector3 {
  const v = p instanceof THREE.Vector3 ? p.clone() : new THREE.Vector3(p.x, p.y, p.z);
  return v.project(cam);
}

// ---------------------------------------------------------------------------
// Construction / API
// ---------------------------------------------------------------------------

describe('PlayerRig construction (node, no document)', () => {
  it('does not require a DOM and builds a bounded mesh set', () => {
    expect(typeof document).toBe('undefined');
    const rig = new PlayerRig();
    expect(rig.group).toBeInstanceOf(THREE.Group);
    expect(rig.group.name).toBe('playerRig');
    expect(rig.group.children.length).toBeGreaterThanOrEqual(2);
    const dbg = rig.getDebugState();
    expect(dbg.meshCount).toBeGreaterThan(25);
    expect(dbg.meshCount).toBeLessThanOrEqual(80);
    expect(dbg.texturesActive).toBe(false); // node fallback
    // First person is the safe default: head/cap hidden.
    expect(rig.isFirstPerson()).toBe(true);
    expect(dbg.headVisible).toBe(false);
    expect(rig.isVisible()).toBe(true);
    expect(dbg.groupVisible).toBe(true);
    expect(dbg.rider.reachErrorLegs.every((e) => Math.abs(e) < 0.05)).toBe(true);
    rig.dispose();
  });

  it('board geometry helpers describe a real popsicle deck', () => {
    const L = BOARD.length;
    const W = BOARD.width;
    expect(BOARD_GEOMETRY_INFO.length).toBeCloseTo(L, 6);
    expect(BOARD_GEOMETRY_INFO.width).toBeCloseTo(W, 6);
    expect(deckHalfWidth(0)).toBeCloseTo(W / 2, 2);
    // Narrow rounded nose/tail.
    expect(deckHalfWidth(L / 2)).toBeLessThan(0.005);
    expect(deckHalfWidth(L * 0.44)).toBeGreaterThan(0.02);
    expect(deckHalfWidth(L * 0.44)).toBeLessThan(deckHalfWidth(0) * 0.92);
    expect(deckHalfWidth(L * 0.48)).toBeLessThan(deckHalfWidth(0) * 0.6);
    // Kicked nose/tail.
    const flat = deckTopSurfaceY(0, 0);
    const nose = deckTopSurfaceY(0, -L / 2);
    const mid = deckTopSurfaceY(0, -L * 0.34);
    expect(nose - flat).toBeGreaterThan(0.045);
    expect(mid - flat).toBeGreaterThan(0.005);
    expect(mid - flat).toBeLessThan(nose - flat);
    // Concave: edges higher than centre at the same z.
    expect(deckTopSurfaceY(0.09, 0.05)).toBeGreaterThan(deckTopSurfaceY(0, 0.05) + 0.008);
    // Popsicle planform is symmetric.
    expect(deckHalfWidth(0.2)).toBeCloseTo(deckHalfWidth(-0.2), 8);
  });
});

describe('Terry rider model', () => {
  const TERRY_MESHES = [
    'terry_torso',
    'terry_head',
    'terry_capBrim',
    'terry_upperArmL',
    'terry_forearmL',
    'terry_handL',
    'terry_upperArmR',
    'terry_forearmR',
    'terry_handR',
    'terry_thighL',
    'terry_shinL',
    'terry_shoeL',
    'terry_thighR',
    'terry_shinR',
    'terry_shoeR',
  ];

  it('replaces the procedural rider with the 15 baked Terry part meshes', () => {
    const rig = new PlayerRig();
    for (const name of TERRY_MESHES) {
      const mesh = rig.group.getObjectByName(name) as THREE.Mesh | null;
      expect(mesh, name).toBeInstanceOf(THREE.Mesh);
      const geo = mesh!.geometry;
      const count = geo.getAttribute('position').count;
      expect(count, `${name} vertex count`).toBeGreaterThan(300);
      expect(geo.getAttribute('normal').count, `${name} normals`).toBe(count);
      expect(geo.getAttribute('uv').count, `${name} uvs`).toBe(count);
      expect(geo.index, `${name} indexed`).not.toBeNull();
      expect(mesh!.castShadow, `${name} casts shadow`).toBe(true);
    }
    // Old procedural body meshes are gone.
    for (const oldName of ['torso', 'pelvis', 'hoodTrim', 'upperArm_left', 'handMesh_left', 'shoeUpper_left']) {
      expect(rig.group.getObjectByName(oldName), oldName).toBeUndefined();
    }
    // Limbs keep the source illustration + inferred-reverse material slots.
    const arm = rig.group.getObjectByName('terry_upperArmL') as THREE.Mesh;
    expect(Array.isArray(arm.material)).toBe(true);
    const armMats = arm.material as THREE.MeshStandardMaterial[];
    expect(armMats.map((m) => m.name)).toEqual(['terry-illust_right_upper_arm', 'terry-rev_right_upper_arm']);
    expect(arm.geometry.groups.length).toBe(2);
    // Torso/head use single baked atlas materials; node keeps the flat fallback
    // colour because image textures stream only in the browser.
    const head = rig.group.getObjectByName('terry_head') as THREE.Mesh;
    expect(Array.isArray(head.material)).toBe(false);
    const headMat = head.material as THREE.MeshStandardMaterial;
    expect(headMat.name).toBe('terry-atlas_head');
    expect(headMat.map).toBeNull();
    const torso = rig.group.getObjectByName('terry_torso') as THREE.Mesh;
    expect((torso.material as THREE.MeshStandardMaterial).name).toBe('terry-atlas_torso');
    // Board (18 meshes) + 15 Terry parts + 2 sneaker-top plugs.
    expect(rig.getDebugState().meshCount).toBe(35);
    rig.dispose();
  });

  it('hides torso/head in first person, shows them in third person and keeps arms/legs visible', () => {
    const rig = new PlayerRig();
    const torso = rig.group.getObjectByName('terry_torso')!;
    const head = rig.group.getObjectByName('terry_head')!;
    const cap = rig.group.getObjectByName('terry_capBrim')!;
    const arm = rig.group.getObjectByName('terry_upperArmL')!;
    const hand = rig.group.getObjectByName('terry_handL')!;
    const shoe = rig.group.getObjectByName('terry_shoeL')!;
    // Default: first person.
    expect(isVisibleInHierarchy(torso)).toBe(false);
    expect(isVisibleInHierarchy(head)).toBe(false);
    expect(isVisibleInHierarchy(cap)).toBe(false);
    expect(isVisibleInHierarchy(arm)).toBe(true);
    expect(isVisibleInHierarchy(hand)).toBe(true);
    expect(isVisibleInHierarchy(shoe)).toBe(true);
    // Third person reveals the full Terry silhouette.
    rig.setFirstPerson(false);
    expect(isVisibleInHierarchy(torso)).toBe(true);
    expect(isVisibleInHierarchy(head)).toBe(true);
    expect(isVisibleInHierarchy(cap)).toBe(true);
    rig.setFirstPerson(true);
    expect(isVisibleInHierarchy(head)).toBe(false);
    rig.dispose();
  });

  it('assembles Terry at human scale with sneakers planted on the deck in third person', () => {
    const rig = new PlayerRig();
    rig.setFirstPerson(false);
    const player = makePlayer({ speed: 5, forwardSpeed: 5, velocity: { x: 0, y: 0, z: -5 } });
    const board = makeBoard(player);
    step(rig, player, board, 0.6);
    rig.group.updateMatrixWorld(true);
    const bounds = new THREE.Box3();
    for (const name of TERRY_MESHES) {
      const mesh = rig.group.getObjectByName(name) as THREE.Mesh;
      bounds.expandByObject(mesh);
    }
    // Deck top is 0.094 m above the ground reference; the cap tops out near 1.74 m.
    expect(bounds.min.y).toBeGreaterThan(0.05);
    expect(bounds.min.y).toBeLessThan(0.16);
    expect(bounds.max.y).toBeGreaterThan(1.55);
    expect(bounds.max.y).toBeLessThan(1.85);
    // Head mesh sits above the torso mesh (skull-base pivot at 1.417 m rest).
    const head = rig.group.getObjectByName('terry_head') as THREE.Mesh;
    const torso = rig.group.getObjectByName('terry_torso') as THREE.Mesh;
    const headBox = new THREE.Box3().setFromObject(head);
    const torsoBox = new THREE.Box3().setFromObject(torso);
    expect(headBox.min.y).toBeGreaterThan(torsoBox.min.y + 0.5);
    expect(headBox.max.y).toBeGreaterThan(torsoBox.max.y);
    rig.dispose();
  });
});

describe('PlayerRig colors', () => {
  it('returns defaults, merges partial updates and returns copies', () => {
    const rig = new PlayerRig();
    const c0 = rig.getColors();
    expect(c0).toEqual(DEFAULT_PLAYER_COLORS);
    // Copy semantics.
    (c0 as { deckPrimary: string }).deckPrimary = '#000000';
    expect(rig.getColors().deckPrimary).toBe(DEFAULT_PLAYER_COLORS.deckPrimary);

    rig.setColors({ deckPrimary: '#1f8a8c', deckAccent: '#e3437a', wheel: '#8fd0c8' });
    const c1 = rig.getColors();
    expect(c1.deckPrimary).toBe('#1f8a8c');
    expect(c1.deckAccent).toBe('#e3437a');
    expect(c1.wheel).toBe('#8fd0c8');
    expect(c1.shirt).toBe(DEFAULT_PLAYER_COLORS.shirt);
    expect(c1.shoes).toBe(DEFAULT_PLAYER_COLORS.shoes);

    // Partial follow-up keeps previous custom values.
    rig.setColors({ hat: '#b9d44a' });
    const c2 = rig.getColors();
    expect(c2.hat).toBe('#b9d44a');
    expect(c2.deckPrimary).toBe('#1f8a8c');

    // Invalid values are ignored.
    rig.setColors({ shirt: 'not a color!!', pants: '' });
    const c3 = rig.getColors();
    expect(c3.shirt).toBe(DEFAULT_PLAYER_COLORS.shirt);
    expect(c3.pants).toBe(DEFAULT_PLAYER_COLORS.pants);

    // Reset keeps customization.
    rig.reset();
    expect(rig.getColors().deckPrimary).toBe('#1f8a8c');
    expect(rig.getColors().hat).toBe('#b9d44a');
    rig.dispose();
  });

  it('supports all customization fields from the contract', () => {
    const rig = new PlayerRig();
    rig.setColors({
      deckPrimary: '#e5613f',
      deckAccent: '#f2b33d',
      grip: '#171514',
      wheel: '#f4ead8',
      shirt: '#2c4a57',
      pants: '#171514',
      shoes: '#f2e8d5',
      hat: '#7a3ea8',
      skin: '#8d5a3b',
    });
    const c = rig.getColors();
    expect(Object.keys(c).sort()).toEqual(
      ['deckAccent', 'deckPrimary', 'grip', 'hat', 'pants', 'shirt', 'shoes', 'skin', 'wheel'].sort(),
    );
    expect(c.skin).toBe('#8d5a3b');
    rig.dispose();
  });
});

describe('PlayerRig visibility / first-person toggle', () => {
  it('toggles group visibility and head visibility', () => {
    const rig = new PlayerRig();
    rig.setVisible(false);
    expect(rig.group.visible).toBe(false);
    expect(rig.isVisible()).toBe(false);
    rig.setVisible(true);
    expect(rig.group.visible).toBe(true);

    rig.setFirstPerson(false);
    expect(rig.isFirstPerson()).toBe(false);
    let dbg = rig.getDebugState();
    expect(dbg.headVisible).toBe(true);
    expect(dbg.rider.headVisible).toBe(true);
    rig.setFirstPerson(true);
    dbg = rig.getDebugState();
    expect(dbg.headVisible).toBe(false);
    rig.dispose();
  });
});

// ---------------------------------------------------------------------------
// Two-bone IK helper
// ---------------------------------------------------------------------------

describe('solveTwoBoneIK', () => {
  const upper = 0.44;
  const lower = 0.43;

  it('reaches a reachable target with analytic bone lengths and pole direction', () => {
    const root = { x: 0, y: 1, z: 0 };
    const target = { x: 0.05, y: 0.3, z: 0.1 };
    const pole = { x: 1, y: 0, z: 0 };
    const out = createIKResult();
    const res = solveTwoBoneIK(root, target, pole, upper, lower, out);
    expect(res).toBe(out);
    expect(res.reached).toBe(true);
    expect(res.end.x).toBeCloseTo(target.x, 6);
    expect(res.end.y).toBeCloseTo(target.y, 6);
    expect(res.end.z).toBeCloseTo(target.z, 6);
    expect(Math.hypot(res.joint.x - root.x, res.joint.y - root.y, res.joint.z - root.z)).toBeCloseTo(upper, 6);
    expect(Math.hypot(res.end.x - res.joint.x, res.end.y - res.joint.y, res.end.z - res.joint.z)).toBeCloseTo(lower, 6);
    // Knee bends toward +X because of the pole.
    expect(res.joint.x).toBeGreaterThan(0.2);
    // Root → joint → end chain is planar with root→target and pole.
    const n = new THREE.Vector3(target.x - root.x, target.y - root.y, target.z - root.z).normalize();
    const j = new THREE.Vector3(res.joint.x - root.x, res.joint.y - root.y, res.joint.z - root.z);
    expect(j.dot(n)).toBeGreaterThan(0);
  });

  it('clamps over-extended and too-close targets while keeping bone lengths', () => {
    const root = { x: 0, y: 1, z: 0 };
    const pole = { x: 0, y: 0, z: -1 };
    // Over-extended.
    const far = solveTwoBoneIK(root, { x: 0, y: -1.5, z: 0 }, pole, upper, lower);
    expect(far.reached).toBe(false);
    expect(far.reach).toBeLessThan(upper + lower);
    expect(far.reach).toBeGreaterThan(upper + lower - 0.001);
    expect(Math.hypot(far.end.x - root.x, far.end.y - root.y, far.end.z - root.z)).toBeCloseTo(far.reach, 6);
    expect(Math.hypot(far.joint.x - root.x, far.joint.y - root.y, far.joint.z - root.z)).toBeCloseTo(upper, 5);
    expect(Math.hypot(far.end.x - far.joint.x, far.end.y - far.joint.y, far.end.z - far.joint.z)).toBeCloseTo(lower, 5);
    // Too close (inside minimum reach |upper − lower|).
    const near = solveTwoBoneIK(root, { x: 0.001, y: 0.996, z: 0 }, pole, upper, lower);
    expect(near.reached).toBe(false);
    expect(near.reach).toBeGreaterThan(Math.abs(upper - lower) - 0.001);
    expect(Number.isFinite(near.joint.x + near.joint.y + near.joint.z)).toBe(true);
    expect(Math.hypot(near.joint.x - root.x, near.joint.y - root.y, near.joint.z - root.z)).toBeCloseTo(upper, 5);
  });

  it('stays finite for degenerate inputs (zero target, parallel pole, NaN)', () => {
    const root = { x: 0, y: 1, z: 0 };
    const straightDown = solveTwoBoneIK(root, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, upper, lower);
    for (const p of [straightDown.joint, straightDown.end]) {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)).toBe(true);
    }
    expect(straightDown.end.y).toBeLessThan(root.y);
    const nan = solveTwoBoneIK(
      { x: Number.NaN, y: 1, z: 0 },
      { x: 0, y: Number.NaN, z: 0 },
      { x: Number.NaN, y: 0, z: 0 },
      upper,
      lower,
    );
    expect(Number.isFinite(nan.joint.x + nan.joint.y + nan.joint.z + nan.end.x + nan.end.y + nan.end.z)).toBe(true);
  });

  it('leaves the knee bend direction responsive to the pole', () => {
    const root = { x: 0, y: 1, z: 0 };
    const target = { x: 0, y: 0.3, z: 0 };
    const a = solveTwoBoneIK(root, target, { x: 1, y: 0, z: 0 }, upper, lower);
    const b = solveTwoBoneIK(root, target, { x: 0, y: 0, z: -1 }, upper, lower);
    expect(a.joint.x).toBeGreaterThan(0.15);
    expect(Math.abs(a.joint.z)).toBeLessThan(1e-6);
    expect(b.joint.z).toBeLessThan(-0.15);
    expect(Math.abs(b.joint.x)).toBeLessThan(1e-6);
  });
});

// ---------------------------------------------------------------------------
// Board transform + animation states
// ---------------------------------------------------------------------------

describe('PlayerRig update — authoritative board transform & states', () => {
  it('applies BoardState position/quaternion verbatim without double-applying flip angles', () => {
    const rig = new PlayerRig();
    const player = makePlayer({ yaw: 0.7, position: { x: 3, y: 0, z: -2 } });
    // Authoritative quaternion includes a 140° flip + 35° shove + yaw; the flipAngle
    // field is intentionally bogus to prove it is NOT applied again.
    const qWorld = quatMul(yawQuat(0.7), quatMul(axisAngleQuat(0, 1, 0, 0.6), axisAngleQuat(0, 0, 1, 2.4)));
    const board = makeBoard(player, {
      position: { x: 3.02, y: 0.42, z: -1.98 },
      quaternion: qWorld,
      flipAngle: 99,
      shoveAngle: -99,
      flipProgress: 0.6,
      shoveProgress: 0.4,
      activeTrickId: 'kickflip',
    });
    player.mode = 'air';
    player.grounded = false;
    player.airTime = 0.2;
    rig.update(1 / 60, player, board);
    const dbg = rig.getDebugState();
    expect(dbg.boardPosition.x).toBeCloseTo(3.02, 8);
    expect(dbg.boardPosition.y).toBeCloseTo(0.42, 8);
    expect(dbg.boardPosition.z).toBeCloseTo(-1.98, 8);
    expect(dbg.boardQuaternion.x).toBeCloseTo(qWorld.x, 8);
    expect(dbg.boardQuaternion.y).toBeCloseTo(qWorld.y, 8);
    expect(dbg.boardQuaternion.z).toBeCloseTo(qWorld.z, 8);
    expect(dbg.boardQuaternion.w).toBeCloseTo(qWorld.w, 8);
    // Rider root follows player yaw (upright, not board's flip rotation).
    const qPlayer = yawQuat(0.7);
    // Root has carve/bail roll ≈ 0 in this fresh state.
    expect(Math.abs(dbg.rider.rootQuaternion.y)).toBeCloseTo(Math.abs(qPlayer.y), 3);
    rig.dispose();
  });

  it('planted feet stay on the deck anchors (regular & goofy stance)', () => {
    for (const stance of ['regular', 'goofy', 'switch'] as const) {
      const rig = new PlayerRig();
      const player = makePlayer({ stanceVisual: stance, speed: 5, forwardSpeed: 5, velocity: { x: 0, y: 0, z: -5 } });
      const board = makeBoard(player);
      step(rig, player, board, 1.2);
      const dbg = rig.getDebugState();
      expect(dbg.rider.reachErrorLegs.every((e) => Math.abs(e) < 0.02)).toBe(true);
      const s = stance === 'regular' ? 1 : -1;
      const frontLocal: Vec3 = {
        x: -s * 0.026,
        y: deckTopSurfaceY(-s * 0.026, -0.165) - 0.094 + TERRY_ANKLE_H,
        z: -0.165,
      };
      const backLocal: Vec3 = {
        x: -s * 0.018,
        y: deckTopSurfaceY(-s * 0.018, 0.178) - 0.094 + TERRY_ANKLE_H,
        z: 0.178,
      };
      const expectedFront = boardPointWorld(board, frontLocal);
      const expectedBack = boardPointWorld(board, backLocal);
      const anklesWorld = dbg.rider.ankles.map((a) => riderPointToWorld(rig, a, player));
      // Left foot is index 0; regular → left forward, goofy/switch → right forward.
      const frontIdx = s === 1 ? 0 : 1;
      const backIdx = 1 - frontIdx;
      const dFront = Math.hypot(
        anklesWorld[frontIdx].x - expectedFront.x,
        anklesWorld[frontIdx].y - expectedFront.y,
        anklesWorld[frontIdx].z - expectedFront.z,
      );
      const dBack = Math.hypot(
        anklesWorld[backIdx].x - expectedBack.x,
        anklesWorld[backIdx].y - expectedBack.y,
        anklesWorld[backIdx].z - expectedBack.z,
      );
      expect(dFront).toBeLessThan(0.025);
      expect(dBack).toBeLessThan(0.025);
      // Knee sits between hip and ankle and bends toward the toe side (+X regular).
      const knee = dbg.rider.knees[frontIdx];
      const hip = dbg.rider.hips[frontIdx];
      const ankle = dbg.rider.ankles[frontIdx];
      expect(knee.y).toBeLessThan(hip.y);
      expect(knee.y).toBeGreaterThan(ankle.y);
      expect(knee.x * s).toBeGreaterThan(hip.x * s);
      expect(knee.x * s).toBeLessThan(ankle.x * s + 0.12);
      rig.dispose();
    }
  });

  it('runs every state with finite transforms and plausible pose weights', () => {
    const rig = new PlayerRig();
    const player = makePlayer({ speed: 6, forwardSpeed: 6, velocity: { x: 0, y: 0, z: -6 }, distance: 10 });

    // Idle coast.
    rig.update(1 / 60, player, makeBoard(player));
    expectRigFinite(rig);
    expect(rig.getDebugState().pose.air).toBeLessThan(0.5);

    // Push cycle.
    player.pushing = true;
    let board = makeBoard(player);
    step(rig, player, board, 0.9, 1 / 60, (t, pl) => {
      pl.distance = 10 + t * 6;
      pl.position.z = -t * 6;
    });
    let dbg = rig.getDebugState();
    expect(dbg.pose.pushWeight).toBeGreaterThan(0.85);
    expect(dbg.pose.pushPhase).toBeGreaterThanOrEqual(0);
    expect(dbg.pose.pushPhase).toBeLessThan(1);
    expectRigFinite(rig);
    // Pushing right foot (back foot) leaves the deck tail anchor at some point in the cycle.
    let maxBackFootZ = -Infinity;
    step(rig, player, board, 0.44, 1 / 60, (t, pl) => {
      pl.distance = 15.4 + t * 6;
      pl.position.z = -1.44 - t * 6;
      const d = rig.getDebugState();
      maxBackFootZ = Math.max(maxBackFootZ, d.rider.ankles[1].z);
    });
    expect(maxBackFootZ).toBeGreaterThan(0.2);
    player.pushing = false;

    // Carve left (positive yaw turn) → carve signal positive, truck steers, body rolls.
    let yaw = 0;
    step(
      rig,
      player,
      board,
      1.0,
      1 / 60,
      (_t, pl, bd) => {
        yaw += (1.9 / 60) * 1;
        pl.yaw = yaw;
        pl.velocity = { x: -Math.sin(yaw) * 6, y: 0, z: -Math.cos(yaw) * 6 };
        pl.position.x = -Math.sin(yaw) * 6 * 0.2;
        pl.position.z = -1.44 - Math.cos(yaw) * 6 * 0.2;
        bd.position.x = pl.position.x;
        bd.position.z = pl.position.z;
        bd.quaternion = yawQuat(yaw);
      },
    );
    dbg = rig.getDebugState();
    expect(dbg.pose.carve).toBeGreaterThan(0.35);
    expect(dbg.boardSteer).toBeGreaterThan(0.25);
    expectRigFinite(rig);

    // Crouch / charge.
    const crouchRig = new PlayerRig();
    const plCrouch = makePlayer({ crouch: 0.9, jumpCharge: 0.8, speed: 3, forwardSpeed: 3 });
    step(crouchRig, plCrouch, makeBoard(plCrouch), 0.5);
    dbg = crouchRig.getDebugState();
    expect(dbg.pose.crouch).toBeGreaterThan(0.7);
    expect(dbg.rider.hips[0].y).toBeLessThan(0.84);
    expectRigFinite(crouchRig);
    crouchRig.dispose();

    // Air + kickflip.
    const airRig = new PlayerRig();
    const plAir = makePlayer({ mode: 'air', grounded: false, airTime: 0.25, position: { x: 1, y: 0.7, z: -3 }, speed: 6, velocity: { x: 0, y: 2, z: -6 } });
    const bdFlip = makeBoard(plAir, {
      activeTrickId: 'kickflip',
      flipProgress: 0.35,
      flipAngle: 2,
      quaternion: axisAngleQuat(0, 0, 1, 2),
    });
    step(airRig, plAir, bdFlip, 0.25, 1 / 60, (_t, pl, bd) => {
      pl.airTime += 1 / 60;
      bd.flipProgress = Math.min(0.4, bd.flipProgress + 0.002);
      bd.quaternion = axisAngleQuat(0, 0, 1, bd.flipProgress * Math.PI * 2);
    });
    dbg = airRig.getDebugState();
    expect(dbg.pose.air).toBeGreaterThan(0.85);
    expect(dbg.pose.feetLift).toBeGreaterThan(0.4);
    expect(dbg.pose.flickDir).toBe(-1);
    expect(dbg.pose.flipPush).toBeGreaterThan(0.1);
    expectRigFinite(airRig);
    // Board keeps its authoritative spinning quaternion.
    expect(Math.abs(dbg.boardQuaternion.z)).toBeGreaterThan(0.1);
    airRig.dispose();

    // Heelflip direction.
    const heelRig = new PlayerRig();
    const plHeel = makePlayer({ mode: 'air', grounded: false, airTime: 0.2, speed: 5 });
    step(heelRig, plHeel, makeBoard(plHeel, { activeTrickId: 'heelflip', flipProgress: 0.3 }), 0.3, 1 / 60, (_t, pl, bd) => {
      bd.flipProgress = Math.min(0.38, bd.flipProgress + 0.002);
    });
    expect(heelRig.getDebugState().pose.flickDir).toBe(1);
    expect(heelRig.getDebugState().pose.flipPush).toBeGreaterThan(0.2);
    heelRig.dispose();

    // Shove-it.
    const shoveRig = new PlayerRig();
    const plShove = makePlayer({ mode: 'air', grounded: false, airTime: 0.2, speed: 5 });
    step(shoveRig, plShove, makeBoard(plShove, { activeTrickId: 'pop-shove-it', shoveProgress: 0.3 }), 0.3, 1 / 60, (_t, _pl, bd) => {
      bd.shoveProgress = Math.min(0.38, bd.shoveProgress + 0.002);
    });
    expect(shoveRig.getDebugState().pose.shovePush).toBeGreaterThan(0.2);
    expectRigFinite(shoveRig);
    shoveRig.dispose();

    // Grab.
    const grabRig = new PlayerRig();
    const plGrab = makePlayer({ mode: 'air', grounded: false, airTime: 0.35, position: { x: 0, y: 0.8, z: 0 }, speed: 5 });
    step(grabRig, plGrab, makeBoard(plGrab, { activeTrickId: 'indy', grabAmount: 1 }), 0.6, 1 / 60, (_t, pl, bd) => {
      pl.airTime += 1 / 600;
      bd.grabAmount = 1;
    });
    dbg = grabRig.getDebugState();
    expect(dbg.pose.grab).toBeGreaterThan(0.85);
    expect(dbg.pose.grabHand).toBe(1); // indy = back (right) hand for regular
    expect(dbg.rider.hips[0].y).toBeLessThan(0.66); // deep tuck
    expectRigFinite(grabRig);
    grabRig.dispose();

    // Melon grab uses the front hand.
    const melonRig = new PlayerRig();
    const plMelon = makePlayer({ mode: 'air', grounded: false, airTime: 0.3, position: { x: 0, y: 0.8, z: 0 } });
    step(melonRig, plMelon, makeBoard(plMelon, { activeTrickId: 'melon', grabAmount: 1 }), 0.4, 1 / 60, (_t, _pl, bd) => {
      bd.grabAmount = 1;
    });
    expect(melonRig.getDebugState().pose.grabHand).toBe(-1);
    expectRigFinite(melonRig);
    melonRig.dispose();

    // Grind with balance sway.
    const grindRig = new PlayerRig();
    const plGrind = makePlayer({ mode: 'grind', grounded: true, speed: 7, forwardSpeed: 7, balance: 0.6, balanceDanger: 0.4, grindTargetId: 'rail1' });
    step(grindRig, plGrind, makeBoard(plGrind), 0.8);
    dbg = grindRig.getDebugState();
    expect(dbg.pose.grind).toBeGreaterThan(0.85);
    expect(dbg.pose.sway).toBeGreaterThan(0.3);
    // Wide balance arms.
    const wristSpan = Math.abs(dbg.rider.wrists[1].x - dbg.rider.wrists[0].x);
    expect(wristSpan).toBeGreaterThan(0.6);
    expectRigFinite(grindRig);
    grindRig.dispose();

    // Manual & nose manual.
    for (const kind of ['manual', 'nose'] as const) {
      const manRig = new PlayerRig();
      const plMan = makePlayer({ mode: 'manual', manualKind: kind, speed: 6, forwardSpeed: 6, balance: -0.5 });
      const bdMan = makeBoard(plMan, { quaternion: axisAngleQuat(1, 0, 0, kind === 'nose' ? 0.22 : -0.22) });
      step(manRig, plMan, bdMan, 0.8, 1 / 60, (_t, pl) => {
        bdMan.position.x = pl.position.x;
        bdMan.position.z = pl.position.z;
      });
      dbg = manRig.getDebugState();
      expect(dbg.pose.manual).toBeGreaterThan(0.85);
      expect(Math.abs(dbg.pose.sway + 0.5)).toBeLessThan(0.2);
      expectRigFinite(manRig);
      manRig.dispose();
    }

    // Bail + separated board.
    const bailRig = new PlayerRig();
    const plBail = makePlayer({ mode: 'bail', grounded: false, bailTimer: 0.5, speed: 4, position: { x: 2, y: 0, z: -1 } });
    const bdBail = makeBoard(plBail, {
      position: { x: 3.4, y: 0.25, z: -2.1 },
      quaternion: axisAngleQuat(1, 0.4, 0.2, 1.9),
      separated: true,
      velocity: { x: 2.5, y: 0.4, z: -3 },
    });
    step(bailRig, plBail, bdBail, 0.8, 1 / 60, (_t, pl) => {
      pl.bailTimer = Math.max(0, pl.bailTimer - 1 / 60);
      bdBail.position.x += 2.5 / 60;
      bdBail.position.z -= 3 / 60;
    });
    dbg = bailRig.getDebugState();
    expect(dbg.pose.bail).toBeGreaterThan(0.9);
    const body = bailRig.group.getObjectByName('riderRoot')!;
    body.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(body, true);
    expect(bounds.min.y).toBeGreaterThanOrEqual(0);
    expect(bounds.min.y).toBeLessThan(0.03);
    expect(bounds.max.y).toBeLessThan(1.25);
    // Board continues independently from the rider/player.
    expect(Math.hypot(dbg.boardPosition.x - dbg.rider.rootPosition.x, dbg.boardPosition.z - dbg.rider.rootPosition.z)).toBeGreaterThan(1.5);
    expectRigFinite(bailRig);
    bailRig.dispose();

    // Return to ground: landing compression.
    const landRig = new PlayerRig();
    const plLand = makePlayer({ mode: 'ground', grounded: true, landingCompression: 0.9, speed: 5, forwardSpeed: 5 });
    step(landRig, plLand, makeBoard(plLand), 0.15);
    dbg = landRig.getDebugState();
    expect(dbg.pose.landing).toBeGreaterThan(0.5);
    expect(dbg.rider.hips[0].y).toBeLessThan(0.84);
    expectRigFinite(landRig);
    landRig.dispose();

    rig.dispose();
  });
});

// ---------------------------------------------------------------------------
// Board motion details
// ---------------------------------------------------------------------------

describe('PlayerRig board dynamics', () => {
  it('spins wheels from distance and responds to speed changes', () => {
    const rig = new PlayerRig();
    const player = makePlayer();
    const board = makeBoard(player);
    rig.update(1 / 60, player, board);
    const spin0 = rig.getDebugState().wheelSpin;
    expect(spin0).toBe(0);

    // Roll forward 2.4 m.
    let t = 0;
    step(rig, player, board, 0.8, 1 / 60, () => {
      t += 1 / 60;
      player.distance = t * 3;
      board.position.z = -t * 3;
    });
    const dbg = rig.getDebugState();
    expect(dbg.wheelSpin).toBeGreaterThan(2.4 / BOARD.wheelRadius - 0.5);
    expect(Math.abs(dbg.wheelSpin)).toBeLessThan(2.4 / BOARD.wheelRadius + 0.5);
    expect(dbg.boardPosition.z).toBeCloseTo(-2.4, 6);

    // Spinning wheels are actually visible on the wheel groups.
    const wheel = rig.group.getObjectByName('wheel_front_right') as THREE.Group | null;
    expect(wheel).not.toBeNull();
    expect(Math.abs(wheel!.rotation.x)).toBeGreaterThan(10);

    // Reset clears everything finite.
    rig.reset();
    const after = rig.getDebugState();
    expect(after.wheelSpin).toBe(0);
    expect(after.pose.time).toBe(0);
    expect(after.pose.pushWeight).toBe(0);
    expect(after.pose.air).toBe(0);
    expect(after.pose.grind).toBe(0);
    expect(after.pose.bail).toBe(0);
    expect(after.boardSteer).toBe(0);
    expectRigFinite(rig);
    rig.dispose();
  });

  it('moves the board around the world with BoardState', () => {
    const rig = new PlayerRig();
    const player = makePlayer({ position: { x: -12, y: 1.5, z: 40 }, yaw: 2.2, velocity: { x: 0, y: 0, z: -6 } });
    const board = makeBoard(player, { position: { x: -11.8, y: 1.6, z: 40.2 }, quaternion: yawQuat(2.2) });
    step(rig, player, board, 0.4);
    const dbg = rig.getDebugState();
    expect(dbg.boardPosition.x).toBeCloseTo(-11.8, 6);
    expect(dbg.boardPosition.y).toBeCloseTo(1.6, 6);
    expect(dbg.boardPosition.z).toBeCloseTo(40.2, 6);
    expectRigFinite(rig);
    rig.dispose();
  });

  it('steers the front truck from carving and relaxes when straight', () => {
    const rig = new PlayerRig();
    const player = makePlayer({ speed: 6, forwardSpeed: 6, velocity: { x: 0, y: 0, z: -6 } });
    const board = makeBoard(player);
    let yaw = 0;
    step(rig, player, board, 0.8, 1 / 60, () => {
      yaw -= 1.8 / 60; // carve right
      player.yaw = yaw;
      player.velocity = { x: -Math.sin(yaw) * 6, y: 0, z: -Math.cos(yaw) * 6 };
    });
    let dbg = rig.getDebugState();
    expect(dbg.pose.carve).toBeLessThan(-0.3);
    expect(dbg.boardSteer).toBeLessThan(-0.2);
    const hanger = rig.group.getObjectByName('truck_front_hanger') as THREE.Group | null;
    expect(hanger).not.toBeNull();
    expect(hanger!.rotation.y).toBeLessThan(-0.05);
    // Ride straight for a while → steer relaxes back toward zero.
    step(rig, player, board, 1.2, 1 / 60, () => {
      const p = player;
      p.velocity = { x: -Math.sin(p.yaw) * 6, y: 0, z: -Math.cos(p.yaw) * 6 };
    });
    dbg = rig.getDebugState();
    expect(Math.abs(dbg.boardSteer)).toBeLessThan(0.12);
    rig.dispose();
  });
});

// ---------------------------------------------------------------------------
// First-person framing & determinism
// ---------------------------------------------------------------------------

describe('PlayerRig first-person framing', () => {
  it('keeps first-person body joints clear of the camera near plane', () => {
    const states: { name: string; player: PlayerState; board?: Partial<BoardState> }[] = [
      { name: 'idle', player: makePlayer({ speed: 5, forwardSpeed: 5, velocity: { x: 0, y: 0, z: -5 } }) },
      { name: 'crouch', player: makePlayer({ crouch: 1, jumpCharge: 1, speed: 3 }) },
      { name: 'air', player: makePlayer({ mode: 'air', grounded: false, airTime: 0.3, position: { x: 0, y: 0.8, z: 0 } }) },
      { name: 'grab', player: makePlayer({ mode: 'air', grounded: false, airTime: 0.4, position: { x: 0, y: 0.8, z: 0 } }), board: { grabAmount: 1, activeTrickId: 'indy' } },
      { name: 'grind', player: makePlayer({ mode: 'grind', grounded: true, speed: 7, balance: 0.4 }) },
      { name: 'bail', player: makePlayer({ mode: 'bail', grounded: false, bailTimer: 0.6 }), board: { separated: true, position: { x: 2, y: 0.1, z: -1.5 } } },
    ];
    for (const st of states) {
      const rig = new PlayerRig();
      const board = makeBoard(st.player, st.board);
      step(rig, st.player, board, 0.7);
      const dbg = rig.getDebugState();
      // Head is hidden in first person.
      expect(dbg.headVisible).toBe(false);
      const eye: Vec3 = { x: 0, y: 1.66, z: -0.06 };
      const pl = st.player;
      const yq = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), pl.yaw);
      const eyeWorldV = new THREE.Vector3(eye.x, eye.y, eye.z).applyQuaternion(yq);
      const eyeWorld: Vec3 = { x: pl.position.x + eyeWorldV.x, y: pl.position.y + eyeWorldV.y, z: pl.position.z + eyeWorldV.z };

      const joints: Vec3[] = [
        dbg.rider.torso,
        ...dbg.rider.shoulders,
        ...dbg.rider.elbows,
        ...dbg.rider.wrists,
        ...dbg.rider.knees,
        ...dbg.rider.ankles,
        ...dbg.rider.hips,
      ];
      // The torso centre can be near the camera on the vertical axis when upright;
      // the parts that must never touch the camera are the upper body joints.
      const upper: { label: string; p: Vec3 }[] = [
        { label: 'shoulderL', p: dbg.rider.shoulders[0] },
        { label: 'shoulderR', p: dbg.rider.shoulders[1] },
        { label: 'elbowL', p: dbg.rider.elbows[0] },
        { label: 'elbowR', p: dbg.rider.elbows[1] },
        { label: 'wristL', p: dbg.rider.wrists[0] },
        { label: 'wristR', p: dbg.rider.wrists[1] },
      ];
      for (const j of upper) {
        const w = riderPointToWorld(rig, j.p, pl);
        const d = Math.hypot(w.x - eyeWorld.x, w.y - eyeWorld.y, w.z - eyeWorld.z);
        expect(d, `${st.name} ${j.label} distance to eye`).toBeGreaterThan(0.18);
      }
      // Every upper joint stays at or below shoulder height (never in front of the lens).
      for (const w of [dbg.rider.shoulders[0], dbg.rider.shoulders[1]]) {
        const ww = riderPointToWorld(rig, w, pl);
        expect(ww.y - pl.position.y, `${st.name} shoulder height`).toBeLessThan(1.58);
      }
      // Idle hands are forward of the body so they peek into the lower view when looking down.
      if (st.name === 'idle') {
        for (const w of dbg.rider.wrists) {
          expect(w.z).toBeLessThan(-0.2);
          expect(w.y).toBeGreaterThan(0.95);
          expect(w.y).toBeLessThan(1.35);
        }
      }
      expect(joints.every(finite3)).toBe(true);
      rig.dispose();
    }
  });

  it('look-down framing (pitch -1.1) shows deck, both shoes and both hands', () => {
    const rig = new PlayerRig();
    const player = makePlayer({ speed: 5, forwardSpeed: 5, velocity: { x: 0, y: 0, z: -5 } });
    const board = makeBoard(player);
    step(rig, player, board, 0.9);
    rig.group.updateMatrixWorld(true);
    const cam = makeFpCamera(player, -1.1);
    const eye = cam.position.clone();
    const dbg = rig.getDebugState();

    // Deck nose, centre and tail project into the downward view and are not
    // occluded by the rider body.
    const deckLocal: Vec3[] = [-0.36, -0.05, 0.36].map((z) => ({ x: 0, y: deckTopSurfaceY(0, z) - DECK_BASE_TOP_Y, z }));
    for (const local of deckLocal) {
      const w = boardPointWorld(board, local);
      const n = ndcOf(cam, w);
      expect(Math.abs(n.x), `deck point ${local.z} x`).toBeLessThanOrEqual(1);
      expect(Math.abs(n.y), `deck point ${local.z} y`).toBeLessThanOrEqual(1);
      const hit = firstVisibleHit(rig, eye, new THREE.Vector3(w.x, w.y, w.z));
      expect(hit, `deck point ${local.z} ray`).not.toBeNull();
      expect(/deck|tire|hub|truck|bolt|wheel/i.test(hit!.object.name), `deck hit "${hit!.object.name}"`).toBe(true);
    }

    // Both hands project inside the view and are the nearest arm/hand surface.
    for (const wrist of dbg.rider.wrists) {
      const w = riderPointToWorld(rig, wrist, player);
      const n = ndcOf(cam, w);
      expect(Math.abs(n.x), 'wrist x').toBeLessThanOrEqual(1);
      expect(Math.abs(n.y), 'wrist y').toBeLessThanOrEqual(1);
      const hit = firstVisibleHit(rig, eye, new THREE.Vector3(w.x, w.y, w.z));
      expect(hit).not.toBeNull();
      expect(/arm|hand|forearm/i.test(hit!.object.name), `hand hit "${hit!.object.name}"`).toBe(true);
    }

    // The visible sneaker toes are not hidden by the thighs/knees: aim the ray
    // at the toe end of each Terry shoe mesh (average of its toe-most vertices).
    for (const shoeName of ['terry_shoeL', 'terry_shoeR']) {
      const shoe = rig.group.getObjectByName(shoeName) as THREE.Mesh | null;
      expect(shoe, `${shoeName} present`).not.toBeNull();
      const posAttr = shoe!.geometry.getAttribute('position');
      let minZ = Infinity;
      for (let i = 0; i < posAttr.count; i++) minZ = Math.min(minZ, posAttr.getZ(i));
      const toe = new THREE.Vector3();
      let count = 0;
      for (let i = 0; i < posAttr.count; i++) {
        if (posAttr.getZ(i) <= minZ + 0.014) {
          toe.x += posAttr.getX(i);
          toe.y += posAttr.getY(i);
          toe.z += posAttr.getZ(i);
          count++;
        }
      }
      toe.multiplyScalar(1 / Math.max(1, count)).applyMatrix4(shoe!.matrixWorld);
      const hit = firstVisibleHit(rig, eye, toe);
      expect(hit, `${shoeName} toe ray`).not.toBeNull();
      expect(/terry_shoe|shoe|sock|calf/i.test(hit!.object.name), `toe hit "${hit!.object.name}"`).toBe(true);
    }

    // Hands also peek into the lower edge with only a slight look-down.
    const cam2 = makeFpCamera(player, -0.1);
    for (const wrist of dbg.rider.wrists) {
      const w = riderPointToWorld(rig, wrist, player);
      const n = ndcOf(cam2, w);
      expect(Math.abs(n.x), 'slight-look wrist x').toBeLessThanOrEqual(1.08);
      expect(Math.abs(n.y), 'slight-look wrist y').toBeLessThanOrEqual(1.12);
      expect(n.z).toBeLessThan(1);
    }
    rig.dispose();
  });

  it('keeps visible rig geometry clear of the camera across FP poses', () => {
    const states: { name: string; player: PlayerState; board?: Partial<BoardState>; carve?: number }[] = [
      { name: 'idle', player: makePlayer({ speed: 5, forwardSpeed: 5, velocity: { x: 0, y: 0, z: -5 } }) },
      { name: 'carve', player: makePlayer({ speed: 6, forwardSpeed: 6, velocity: { x: 0, y: 0, z: -6 } }), carve: 1 },
      { name: 'push', player: makePlayer({ speed: 3, forwardSpeed: 3, pushing: true, velocity: { x: 0, y: 0, z: -3 } }) },
      { name: 'crouch', player: makePlayer({ crouch: 1, jumpCharge: 1, speed: 2 }) },
      { name: 'air', player: makePlayer({ mode: 'air', grounded: false, airTime: 0.3, position: { x: 0, y: 0.8, z: 0 } }) },
      { name: 'grab', player: makePlayer({ mode: 'air', grounded: false, airTime: 0.4, position: { x: 0, y: 0.8, z: 0 } }), board: { grabAmount: 1, activeTrickId: 'indy' } },
      { name: 'grind', player: makePlayer({ mode: 'grind', grounded: true, speed: 7, balance: 0.5 }) },
      { name: 'manual', player: makePlayer({ mode: 'manual', manualKind: 'manual', speed: 5, balance: -0.5 }) },
      { name: 'bail', player: makePlayer({ mode: 'bail', grounded: false, bailTimer: 0.5 }), board: { separated: true, position: { x: 2, y: 0.2, z: -1.5 } } },
    ];
    for (const st of states) {
      const rig = new PlayerRig();
      const player = st.player;
      const board = makeBoard(player, st.board);
      if (st.carve) {
        let yaw = 0;
        step(rig, player, board, 0.9, 1 / 60, () => {
          yaw += (1.8 / 60) * st.carve!;
          player.yaw = yaw;
          board.quaternion = yawQuat(yaw);
        });
      } else {
        step(rig, player, board, 0.7);
      }
      rig.group.updateMatrixWorld(true);
      let nearest = Infinity;
      // Test the nominal eye and the camera's worst-case crouch/landing dip
      // + speed pull (FirstPersonCamera can lower the eye by ~0.55 m).
      for (const [height, forward] of [
        [1.66, 0.06],
        [1.15, 0.11],
      ] as const) {
        const cam = makeFpCamera(player, -0.6, 0, height, forward);
        const eye = cam.position.clone();
        for (const pitch of [-1.25, -1.0, -0.7, -0.4, -0.1, 0.25]) {
          for (const yawOff of [-0.8, -0.4, 0, 0.4, 0.8]) {
            const dir = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(pitch, player.yaw + yawOff, 0, 'YXZ'));
            const ray = new THREE.Raycaster(eye, dir, 0.001, 6);
            const hits = ray.intersectObject(rig.group, true);
            for (const hit of hits) {
              if (isVisibleInHierarchy(hit.object)) nearest = Math.min(nearest, hit.distance);
            }
          }
        }
      }
      expect(nearest, `${st.name} nearest visible rig geometry`).toBeGreaterThan(0.12);
      // No visible head/cap/hair geometry while first-person.
      let visibleHead = false;
      rig.group.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh && /head|cap|hair/i.test(obj.name) && isVisibleInHierarchy(obj)) visibleHead = true;
      });
      expect(visibleHead, `${st.name} hidden head`).toBe(false);
      expectRigFinite(rig);
      rig.dispose();
    }
  });

  it('shows the head in third person with a plausible silhouette', () => {
    const rig = new PlayerRig();
    rig.setFirstPerson(false);
    const player = makePlayer({ speed: 5, forwardSpeed: 5, velocity: { x: 0, y: 0, z: -5 } });
    const board = makeBoard(player);
    step(rig, player, board, 0.5);
    const dbg = rig.getDebugState();
    expect(dbg.headVisible).toBe(true);
    const headWorld = riderPointToWorld(rig, dbg.rider.head, player);
    expect(headWorld.y).toBeGreaterThan(1.5);
    expect(headWorld.y).toBeLessThan(1.85);
    // Shoulders sit a bit below the eye line.
    const sh = riderPointToWorld(rig, dbg.rider.shoulders[0], player);
    expect(sh.y).toBeGreaterThan(1.28);
    expect(sh.y).toBeLessThan(1.5);
    rig.dispose();
  });
});

describe('PlayerRig determinism & disposal', () => {
  it('produces identical transforms for identical input sequences', () => {
    const a = new PlayerRig();
    const b = new PlayerRig();
    const player = makePlayer({ speed: 6, forwardSpeed: 6, velocity: { x: 0, y: 0, z: -6 } });
    const board = makeBoard(player);
    const run = (rig: PlayerRig): RigDebugState => {
      let t = 0;
      let yaw = 0;
      for (let i = 0; i < 90; i++) {
        t += 1 / 60;
        player.pushing = i > 5 && i < 60;
        yaw += (i > 55 && i < 80 ? 2.0 / 60 : 0);
        player.yaw = yaw;
        player.distance = t * 6;
        player.position = { x: -Math.sin(yaw) * t * 6, y: 0, z: -Math.cos(yaw) * t * 6 };
        const bd: BoardState = {
          ...makeBoard(player),
          position: { x: player.position.x, y: 0.094, z: player.position.z },
          quaternion: yawQuat(yaw),
        };
        rig.update(1 / 60, player, bd, i / 90);
      }
      return rig.getDebugState();
    };
    const da = run(a);
    const db = run(b);
    expect(da.boardPosition.x).toBeCloseTo(db.boardPosition.x, 10);
    expect(da.boardPosition.z).toBeCloseTo(db.boardPosition.z, 10);
    expect(da.wheelSpin).toBeCloseTo(db.wheelSpin, 10);
    expect(da.pose.carve).toBeCloseTo(db.pose.carve, 10);
    expect(da.pose.pushPhase).toBeCloseTo(db.pose.pushPhase, 10);
    for (let i = 0; i < 2; i++) {
      expect(da.rider.ankles[i].x).toBeCloseTo(db.rider.ankles[i].x, 9);
      expect(da.rider.ankles[i].y).toBeCloseTo(db.rider.ankles[i].y, 9);
      expect(da.rider.ankles[i].z).toBeCloseTo(db.rider.ankles[i].z, 9);
      expect(da.rider.wrists[i].x).toBeCloseTo(db.rider.wrists[i].x, 9);
      expect(da.rider.knees[i].z).toBeCloseTo(db.rider.knees[i].z, 9);
    }
    a.dispose();
    b.dispose();
  });

  it('handles malformed input snapshots without NaN', () => {
    const rig = new PlayerRig();
    const player = makePlayer({ speed: Number.NaN, yaw: Number.NaN, balance: Number.NaN });
    player.position = { x: Number.NaN, y: 0, z: Number.NaN };
    player.velocity = { x: Number.NaN, y: Number.NaN, z: Number.NaN };
    const board = makeBoard(makePlayer(), {
      quaternion: { x: Number.NaN, y: 0, z: 0, w: 0 },
      position: { x: Number.NaN, y: 0.1, z: 0 },
    });
    rig.update(Number.NaN, player, board, 0.5);
    rig.update(0.016, player, board);
    expectRigFinite(rig);
    rig.reset();
    expectRigFinite(rig);
    rig.dispose();
  });

  it('disposes safely and ignores updates after disposal', () => {
    const rig = new PlayerRig();
    const player = makePlayer();
    const board = makeBoard(player);
    rig.update(1 / 60, player, board);
    rig.dispose();
    expect(rig.getDebugState().disposed).toBe(true);
    expect(() => rig.dispose()).not.toThrow();
    expect(() => rig.update(1 / 60, player, board)).not.toThrow();
    expect(() => rig.setColors({ deckPrimary: '#123456' })).not.toThrow();
    expect(() => rig.reset()).not.toThrow();
    expect(rig.group.children.length).toBe(0);
  });
});
