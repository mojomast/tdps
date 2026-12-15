/**
 * GRIPTAPE — procedural skateboard model (deck, trucks, wheels, hardware).
 *
 * Local frame: origin on the ground under the board centre, nose −Z, tail +Z,
 * up +Y, right +X. BoardState.position / BoardState.quaternion are applied
 * verbatim to the root group (flip/shove angles are already baked in by the
 * controller and are never re-applied here).
 * Owner: rig agent.
 */
import * as THREE from 'three';
import type { BoardState, PlayerState } from '../contracts';
import { BOARD } from '../config/tuning';
import { clamp, clamp01, smoothstep } from '../core/math';
import { approach } from '../animation/limbs';
import type { RigPose } from '../animation/TrickAnimator';
import type { PlayerMaterials } from './PlayerMaterials';
import { lathe, mergeGeos, xform } from './geometry';

export const DECK_HALF_LENGTH = BOARD.length / 2;
export const DECK_HALF_WIDTH = BOARD.width / 2;
export const DECK_THICKNESS = BOARD.deckThickness;
/** Height of the deck top at the centre (wheel radius + truck height + deck thickness). */
export const DECK_BASE_TOP_Y = BOARD.wheelRadius + BOARD.truckHeight + BOARD.deckThickness;

/** Planform half-width of the deck at longitudinal coordinate z (nose −, tail +). */
export function deckHalfWidth(z: number): number {
  const t = Math.min(1, Math.abs(z) / DECK_HALF_LENGTH);
  const taper = 1 - 0.05 * smoothstep(0.42, 0.86, t);
  const e = clamp01((t - 0.78) / 0.22);
  const round = Math.sqrt(Math.max(0, 1 - e * e));
  return DECK_HALF_WIDTH * taper * round;
}

/** Kicktail / nose lift in metres at longitudinal coordinate z. */
export function deckKick(z: number): number {
  const end = smoothstep(0.215, DECK_HALF_LENGTH, Math.abs(z));
  return BOARD.noseTailLift * Math.pow(end, 1.35);
}

/** Deck top surface height in board-local space at (x, z). */
export function deckTopSurfaceY(x: number, z: number): number {
  const hw = Math.max(deckHalfWidth(z), 0.015);
  const nx = Math.min(1, Math.abs(x) / hw);
  return DECK_BASE_TOP_Y + deckKick(z) + BOARD.concave * nx * nx;
}

function buildDeckSurface(top: boolean): THREE.BufferGeometry {
  const nx = 12;
  const nz = 46;
  const cols = nx + 1;
  const count = (nz + 1) * cols;
  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const indices: number[] = [];

  for (let i = 0; i <= nz; i++) {
    const z = -DECK_HALF_LENGTH + (i / nz) * BOARD.length;
    const hw = Math.max(deckHalfWidth(z), 0.0008);
    for (let j = 0; j <= nx; j++) {
      const x = -hw + (j / nx) * hw * 2;
      const yTop = deckTopSurfaceY(x, z);
      const k = i * cols + j;
      positions[k * 3] = x;
      positions[k * 3 + 1] = top ? yTop : yTop - DECK_THICKNESS;
      positions[k * 3 + 2] = z;
      // Underside livery is authored as seen from below with the nose up, so
      // its U coordinate runs opposite to the board-local +X axis.
      const u = clamp01((x + DECK_HALF_WIDTH) / (2 * DECK_HALF_WIDTH));
      uvs[k * 2] = top ? u : 1 - u;
      uvs[k * 2 + 1] = clamp01(1 - (z + DECK_HALF_LENGTH) / BOARD.length);
    }
  }
  for (let i = 0; i < nz; i++) {
    for (let j = 0; j < nx; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      if (top) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildDeckEdge(): THREE.BufferGeometry {
  const n = 72;
  interface OutlinePoint {
    x: number;
    z: number;
    arc: number;
  }
  const loop: OutlinePoint[] = [];
  let arc = 0;
  let prevX = 0;
  let prevZ = -DECK_HALF_LENGTH;
  const push = (x: number, z: number): void => {
    arc += Math.hypot(x - prevX, z - prevZ);
    prevX = x;
    prevZ = z;
    loop.push({ x, z, arc });
  };
  // Right side nose → tail.
  for (let i = 0; i <= n; i++) {
    const z = -DECK_HALF_LENGTH + (i / n) * BOARD.length;
    push(Math.max(0.0006, deckHalfWidth(z)), z);
  }
  // Left side tail → nose.
  for (let i = n; i >= 0; i--) {
    const z = -DECK_HALF_LENGTH + (i / n) * BOARD.length;
    push(-Math.max(0.0006, deckHalfWidth(z)), z);
  }
  // Close the loop.
  loop.push({ x: loop[0].x, z: loop[0].z, arc: arc + 0.001 });

  const rows = loop.length;
  const positions = new Float32Array(rows * 2 * 3);
  const uvs = new Float32Array(rows * 2 * 2);
  const indices: number[] = [];
  for (let r = 0; r < rows; r++) {
    const p = loop[r];
    const yTop = deckTopSurfaceY(p.x, p.z);
    const yBot = yTop - DECK_THICKNESS;
    const u = p.arc / 0.34; // wraps via RepeatWrapping
    // bottom vertex
    let k = r * 2;
    positions[k * 3] = p.x;
    positions[k * 3 + 1] = yBot;
    positions[k * 3 + 2] = p.z;
    uvs[k * 2] = u;
    uvs[k * 2 + 1] = 0;
    // top vertex
    k = r * 2 + 1;
    positions[k * 3] = p.x;
    positions[k * 3 + 1] = yTop;
    positions[k * 3 + 2] = p.z;
    uvs[k * 2] = u;
    uvs[k * 2 + 1] = 1;
  }
  for (let r = 0; r < rows - 1; r++) {
    const a = r * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildTruckGeometry(inward: number): {
  staticGeo: THREE.BufferGeometry;
  bushingGeo: THREE.BufferGeometry;
  hangerGeo: THREE.BufferGeometry;
} {
  const R = BOARD.wheelRadius;
  const t = R + BOARD.truckHeight; // deck bottom reference height
  const kpTopY = R + 0.058; // kingpin head just under the deck
  const kpTopZ = -inward * 0.03;
  const kpBotY = R - 0.008;
  const kpBotZ = -inward * 0.002;
  const kz = kpTopZ - kpBotZ;
  const ky = kpTopY - kpBotY;
  const kLen = Math.hypot(ky, kz);
  const kTilt = Math.atan2(kz, ky); // rotation about X tilting +Y toward +Z
  const kMidY = (kpTopY + kpBotY) * 0.5;
  const kMidZ = (kpTopZ + kpBotZ) * 0.5;
  const ux = 0;
  const uy = ky / kLen; // unit axis pointing from bottom → top (toward deck)
  const uz = kz / kLen;

  // --- Static metal: baseplate, pivot cup, kingpin, nut -----------------------
  const staticParts: THREE.BufferGeometry[] = [];
  staticParts.push(xform(new THREE.BoxGeometry(0.06, 0.008, 0.088), [0, t - 0.003, 0]));
  staticParts.push(xform(new THREE.BoxGeometry(0.044, 0.013, 0.05), [0, t - 0.008, 0]));
  // Pivot cup.
  staticParts.push(
    xform(new THREE.CylinderGeometry(0.0135, 0.0115, 0.018, 10), [0, t - 0.017, inward * 0.03], [inward * -0.25, 0, 0]),
  );
  // Kingpin.
  const kp = xform(new THREE.CylinderGeometry(0.0048, 0.0048, kLen, 8), [0, kMidY, kMidZ], [kTilt, 0, 0]);
  staticParts.push(kp);
  // Kingpin nut (bottom end, under the hanger).
  staticParts.push(
    xform(new THREE.CylinderGeometry(0.0085, 0.0085, 0.009, 6), [0, kpBotY - 0.002 * uy, kpBotZ - 0.002 * uz], [kTilt, 0, 0]),
  );
  // Small baseplate lip.
  staticParts.push(
    xform(new THREE.CylinderGeometry(0.0145, 0.0145, 0.01, 10), [0, t - 0.019, kpTopZ * 0.92], [kTilt, 0, 0]),
  );
  const staticGeo = mergeGeos(staticParts);
  for (const g of staticParts) g.dispose();

  // --- Bushings (accent colored) ---------------------------------------------
  const bushingParts: THREE.BufferGeometry[] = [];
  const bProfile: [number, number][] = [
    [0.0055, -0.009],
    [0.012, -0.0082],
    [0.0165, -0.0035],
    [0.0165, 0.0035],
    [0.012, 0.0082],
    [0.0055, 0.009],
  ];
  const upperPos = [ux, kpTopY - uy * 0.026, kpTopZ - uz * 0.026] as const;
  const lowerPos = [0, kpBotY + uy * 0.022, kpBotZ + uz * 0.022] as const;
  const bushUp = lathe(bProfile, 12);
  xform(bushUp, [upperPos[0], upperPos[1], upperPos[2]], [kTilt, 0, 0], [1.08, 1.05, 1.08]);
  const bushLow = lathe(bProfile, 12);
  xform(bushLow, [lowerPos[0], lowerPos[1], lowerPos[2]], [kTilt, 0, 0], [0.92, 1.0, 0.92]);
  bushingParts.push(bushUp, bushLow);
  const bushingGeo = mergeGeos(bushingParts);
  for (const g of bushingParts) g.dispose();

  // --- Hanger (steers; geometry centred on the axle at origin) ----------------
  const hangerParts: THREE.BufferGeometry[] = [];
  // Bulged centre body.
  hangerParts.push(xform(new THREE.SphereGeometry(0.023, 14, 10), [0, 0, 0], [0, 0, 0], [2.55, 0.82, 1.0]));
  // Tapered arms to the wheels.
  hangerParts.push(xform(new THREE.CylinderGeometry(0.0105, 0.0135, 0.062, 12), [0.064, 0, 0], [0, 0, -Math.PI / 2]));
  hangerParts.push(xform(new THREE.CylinderGeometry(0.0105, 0.0135, 0.062, 12), [-0.064, 0, 0], [0, 0, Math.PI / 2]));
  // Axle.
  hangerParts.push(xform(new THREE.CylinderGeometry(0.0042, 0.0042, 0.234, 10), [0, 0, 0], [0, 0, -Math.PI / 2]));
  // Pivot arm toward the pivot cup.
  const pvFromY = 0.008;
  const pvFromZ = 0;
  const pvToY = t - 0.018 - R; // relative to axle
  const pvToZ = inward * 0.027;
  const pvDy = pvToY - pvFromY;
  const pvDz = pvToZ - pvFromZ;
  const pvLen = Math.hypot(pvDy, pvDz);
  const pvTilt = Math.atan2(pvDz, pvDy);
  hangerParts.push(
    xform(
      new THREE.CylinderGeometry(0.0095, 0.0135, pvLen + 0.012, 10),
      [0, (pvFromY + pvToY) * 0.5, (pvFromZ + pvToZ) * 0.5],
      [pvTilt, 0, 0],
    ),
  );
  // Bushing seat boss under the kingpin.
  hangerParts.push(
    xform(new THREE.CylinderGeometry(0.0155, 0.013, 0.016, 12), [0, -0.004, -inward * 0.006], [kTilt * 0.5, 0, 0]),
  );
  const hangerGeo = mergeGeos(hangerParts);
  for (const g of hangerParts) g.dispose();

  return { staticGeo, bushingGeo, hangerGeo };
}

function buildWheelTire(): THREE.BufferGeometry {
  const W = BOARD.wheelWidth;
  const hh = W / 2;
  // Profile bottom → top along the axle (then rotated so the axle is +X).
  const profile: [number, number][] = [
    [0.012, -hh],
    [0.0185, -hh],
    [0.0242, -hh + 0.0012],
    [0.0263, -hh + 0.0042],
    [0.027, -hh + 0.008],
    [0.0268, -hh + 0.011],
    [0.027, 0],
    [0.0268, hh - 0.011],
    [0.027, hh - 0.008],
    [0.0263, hh - 0.0042],
    [0.0242, hh - 0.0012],
    [0.0185, hh],
    [0.012, hh],
  ];
  const tire = lathe(profile, 20);
  // Lathe axis is Y; rotate so it becomes +X.
  tire.rotateZ(-Math.PI / 2);
  tire.computeVertexNormals();
  return tire;
}

function buildWheelHub(): THREE.BufferGeometry {
  const W = BOARD.wheelWidth;
  const parts: THREE.BufferGeometry[] = [];
  // Bearing housing through the wheel.
  parts.push(xform(new THREE.CylinderGeometry(0.0155, 0.0155, W + 0.002, 16), [0, 0, 0], [0, 0, Math.PI / 2]));
  // Recessed bearing shields on both faces.
  parts.push(xform(new THREE.CylinderGeometry(0.0115, 0.0115, W + 0.005, 14), [0, 0, 0], [0, 0, Math.PI / 2]));
  // Axle nut / core poking out a touch on the outside.
  parts.push(xform(new THREE.CylinderGeometry(0.0062, 0.0062, W + 0.012, 8), [0, 0, 0], [0, 0, Math.PI / 2]));
  const hub = mergeGeos(parts);
  for (const g of parts) g.dispose();
  return hub;
}

interface TruckParts {
  root: THREE.Group;
  hanger: THREE.Group;
  wheels: THREE.Group[];
}

export class BoardModel {
  readonly group = new THREE.Group();
  private readonly visual = new THREE.Group();
  private readonly frontHanger: THREE.Group;
  private readonly rearHanger: THREE.Group;
  private readonly wheelGroups: THREE.Group[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: PlayerMaterials;

  /** Debug / test values. */
  wheelSpin = 0;
  steer = 0;
  lean = 0;
  bob = 0;

  constructor(materials: PlayerMaterials) {
    this.materials = materials;
    this.group.name = 'boardRoot';
    this.visual.name = 'boardVisual';
    this.group.add(this.visual);

    const track = <T extends THREE.BufferGeometry>(g: T): T => {
      this.geometries.push(g);
      return g;
    };

    // --- Deck -----------------------------------------------------------------
    const topMesh = new THREE.Mesh(track(buildDeckSurface(true)), materials.deckGrip);
    topMesh.name = 'deckTop';
    topMesh.castShadow = true;
    topMesh.receiveShadow = true;
    const bottomMesh = new THREE.Mesh(track(buildDeckSurface(false)), materials.deckGraphic);
    bottomMesh.name = 'deckBottom';
    bottomMesh.castShadow = true;
    bottomMesh.receiveShadow = true;
    const edgeMesh = new THREE.Mesh(track(buildDeckEdge()), materials.deckWood);
    edgeMesh.name = 'deckEdge';
    edgeMesh.castShadow = true;
    edgeMesh.receiveShadow = false;
    this.visual.add(topMesh, bottomMesh, edgeMesh);

    // --- Bolts (8 hex heads, one instanced draw call) ---------------------------
    const boltGeo = track(new THREE.CylinderGeometry(0.0062, 0.0062, 0.0034, 6));
    const bolts = new THREE.InstancedMesh(boltGeo, materials.truck, 8);
    bolts.name = 'deckBolts';
    bolts.castShadow = false;
    bolts.receiveShadow = false;
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s1 = new THREE.Vector3(1, 1, 1);
    const pos = new THREE.Vector3();
    const eul = new THREE.Euler();
    let bi = 0;
    for (const zt of [-BOARD.wheelBase / 2, BOARD.wheelBase / 2]) {
      for (const dx of [-0.028, 0.028]) {
        for (const dz of [-0.023, 0.023]) {
          const x = dx;
          const z = zt + dz;
          pos.set(x, deckTopSurfaceY(x, z) + 0.0012, z);
          eul.set(0, dx * 37 + zt * 11, 0);
          q.setFromEuler(eul);
          m4.compose(pos, q, s1);
          bolts.setMatrixAt(bi++, m4);
        }
      }
    }
    bolts.instanceMatrix.needsUpdate = true;
    this.visual.add(bolts);

    // --- Trucks + wheels ---------------------------------------------------------
    const tireGeo = track(buildWheelTire());
    const hubGeo = track(buildWheelHub());
    const front = this.buildTruck(-BOARD.wheelBase / 2, tireGeo, hubGeo, track, 'front');
    const rear = this.buildTruck(BOARD.wheelBase / 2, tireGeo, hubGeo, track, 'rear');
    this.frontHanger = front.hanger;
    this.rearHanger = rear.hanger;
    this.visual.add(front.root, rear.root);
    this.wheelGroups.push(...front.wheels, ...rear.wheels);
    this.visual.position.y = -DECK_BASE_TOP_Y;
  }

  private buildTruck(
    z: number,
    tireGeo: THREE.BufferGeometry,
    hubGeo: THREE.BufferGeometry,
    track: <T extends THREE.BufferGeometry>(g: T) => T,
    tag: string,
  ): TruckParts {
    const mats = this.materials;
    const R = BOARD.wheelRadius;
    const inward = z > 0 ? -1 : 1;
    const geos = buildTruckGeometry(inward);

    const root = new THREE.Group();
    root.name = `truck_${tag}`;
    root.position.set(0, 0, z);

    const staticMesh = new THREE.Mesh(track(geos.staticGeo), mats.truck);
    staticMesh.name = `truck_${tag}_baseplate`;
    staticMesh.castShadow = true;
    const bushingMesh = new THREE.Mesh(track(geos.bushingGeo), mats.bushing);
    bushingMesh.name = `truck_${tag}_bushings`;
    bushingMesh.castShadow = true;
    root.add(staticMesh, bushingMesh);

    const hanger = new THREE.Group();
    hanger.name = `truck_${tag}_hanger`;
    hanger.position.set(0, R, 0);
    const hangerMesh = new THREE.Mesh(track(geos.hangerGeo), mats.truck);
    hangerMesh.name = `truck_${tag}_hangerMesh`;
    hangerMesh.castShadow = true;
    hanger.add(hangerMesh);

    const wheels: THREE.Group[] = [];
    for (const side of [-1, 1]) {
      const wg = new THREE.Group();
      wg.name = `wheel_${tag}_${side < 0 ? 'left' : 'right'}`;
      wg.position.set(side * 0.0985, 0, 0);
      const tire = new THREE.Mesh(tireGeo, mats.wheel);
      tire.name = 'tire';
      tire.castShadow = true;
      tire.receiveShadow = true;
      const hub = new THREE.Mesh(hubGeo, mats.truck);
      hub.name = 'hub';
      hub.castShadow = false;
      wg.add(tire, hub);
      hanger.add(wg);
      wheels.push(wg);
    }
    root.add(hanger);
    return { root, hanger, wheels };
  }

  /** Apply authoritative board transform + procedural truck / wheel motion. */
  update(dt: number, player: Readonly<PlayerState>, board: Readonly<BoardState>, pose: Readonly<RigPose>): void {
    void player;
    const p = board.position;
    const q = board.quaternion;
    if (
      Number.isFinite(p.x) &&
      Number.isFinite(p.y) &&
      Number.isFinite(p.z) &&
      Number.isFinite(q.x) &&
      Number.isFinite(q.y) &&
      Number.isFinite(q.z) &&
      Number.isFinite(q.w)
    ) {
      this.group.position.set(p.x, p.y, p.z);
      this.group.quaternion.set(q.x, q.y, q.z, q.w);
      if (this.group.quaternion.lengthSq() < 1e-8) this.group.quaternion.identity();
      else this.group.quaternion.normalize();
    }

    const d = Number.isFinite(dt) ? clamp(dt, 0, 0.1) : 0;
    // Trucks turn into the carve; front does most of the work.
    const steerTarget = clamp(pose.carve, -1, 1);
    this.steer = approach(this.steer, steerTarget, 10, d);
    this.frontHanger.rotation.y = this.steer * 0.3;
    this.frontHanger.rotation.z = this.steer * 0.085;
    this.rearHanger.rotation.y = -this.steer * 0.045;
    this.rearHanger.rotation.z = -this.steer * 0.022;

    this.wheelSpin = Number.isFinite(pose.wheelSpin) ? pose.wheelSpin : 0;
    for (const wg of this.wheelGroups) wg.rotation.x = -this.wheelSpin;

    this.bob = board.separated ? 0 : clamp(pose.bob, -0.004, 0.004);
    // The board's local origin is the deck-top centre; the wheels hang
    // DECK_BASE_TOP_Y below it (BoardState.position ≈ ground + rideHeight).
    this.visual.position.y = -DECK_BASE_TOP_Y + this.bob;
  }

  reset(): void {
    this.wheelSpin = 0;
    this.steer = 0;
    this.lean = 0;
    this.bob = 0;
    this.group.position.set(0, 0, 0);
    this.group.quaternion.identity();
    this.visual.position.set(0, -DECK_BASE_TOP_Y, 0);
    this.frontHanger.rotation.set(0, 0, 0);
    this.rearHanger.rotation.set(0, 0, 0);
    for (const wg of this.wheelGroups) wg.rotation.set(0, 0, 0);
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    this.geometries.length = 0;
    this.wheelGroups.length = 0;
    this.group.clear();
    this.visual.clear();
  }
}

// Keep tree-shaking-friendly references to helpers used by tests/tools.
export const BOARD_GEOMETRY_INFO = {
  length: BOARD.length,
  width: BOARD.width,
  wheelBase: BOARD.wheelBase,
  wheelRadius: BOARD.wheelRadius,
  halfWidthAtCenter: deckHalfWidth(0),
  topAtCenter: deckTopSurfaceY(0, 0),
  topAtNoseTip: deckTopSurfaceY(0, -DECK_HALF_LENGTH),
  thickness: DECK_THICKNESS,
} as const;
