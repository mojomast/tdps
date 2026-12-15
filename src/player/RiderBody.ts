/**
 * GRIPTAPE â€” Terry rider body with procedural two-bone IK.
 *
 * The rider IS the Terry character from Terry-Revised.blend (plaid flannel,
 * black tee, jeans, white sneakers, backwards ivory cap). Source limb meshes
 * are re-pivoted onto a procedural IK skeleton whose bone lengths match Terry's
 * armature, so every state (push, carve, crouch, air, flip, grab, grind,
 * manual, bail, landing, regular/goofy stance) drives the illustrated model:
 *
 *   torso / head / cap brim    -> torsoGroup / headGroup (hidden in first person)
 *   upperArm / forearm / hand  -> arm -> elbow -> hand groups (first-person arms)
 *   thigh / shin / shoe        -> leg -> knee -> foot groups (planted on the deck)
 *
 * Proportions (metres) come from the source armature "Terry | Pose rig":
 * hip joints at y = 0.801, knees 0.474, ankles 0.141, shoulders 1.335; the cap
 * tops out at 1.743. Owner: rig agent.
 */
import * as THREE from 'three';
import type { BoardState, PhysicsQuery, PlayerState } from '../contracts';
import { BailContact } from './BailContact';
import { clamp, clamp01, lerp } from '../core/math';
import { createIKResult, solveTwoBoneIK, type Vec3Like } from '../animation/limbs';
import { InertialLag3D, Spring1D, inertialOffset } from '../animation/secondaryMotion';
import { ActiveRagdoll, type ActiveRagdollDebug, type ActiveRagdollInput } from '../animation/activeRagdoll';
import type { RigPose } from '../animation/TrickAnimator';
import { DECK_BASE_TOP_Y, deckTopSurfaceY } from './BoardModel';
import { TerryRiderModel } from './terry/terryModel';

// ---------------------------------------------------------------------------
// Proportions (metres, rider-root local frame: +X right, +Y up, âˆ’Z forward)
// ---------------------------------------------------------------------------
/** Hip-centre height / torsoGroup origin in the standing rest pose. */
const TORSO_REST_Y = 0.80;
/** Skull-base pivot (Head bone head) in the standing rest pose. */
const HEAD_REST_Y = 1.417;
const HEAD_PIVOT_LOCAL_Y = HEAD_REST_Y - TORSO_REST_Y; // torsoGroup-local
/** Head centre (debug/eye-line reference) in torsoGroup-local space. */
const HEAD_CENTER_LOCAL_Y = 1.555 - TORSO_REST_Y;

/** Torso origin height while riding â€” tuned for Terry's 0.66 m legs. */
const BASE_HIP_Y = 0.83;
/** Hip joint X and Y offsets in torsoGroup space: [left, right]. */
const HIP_X: readonly [number, number] = [-0.083, 0.086];
const HIP_LOCAL_Y = 0.001;
/** Shoulder joint X offsets in torsoGroup space: [left, right]. */
const SHOULDER_X: readonly [number, number] = [-0.177, 0.186];
const SHOULDER_LOCAL_Y = 0.535; // 1.335 âˆ’ 0.80

// Per-side bone lengths from the source armature: [left, right].
const UPPER_LEG = [0.3275, 0.3286] as const;
const LOWER_LEG = [0.333, 0.3337] as const;
const UPPER_ARM = [0.2624, 0.2611] as const;
const FOREARM = [0.2599, 0.2544] as const;

const BLADE = 0.8; // torso blade angle for a sideways skate stance
const ANKLE_H = 0.139; // ankle joint height above the sneaker sole bottom
const MAX_ARM_REACH = (Math.max(UPPER_ARM[0], UPPER_ARM[1]) + Math.max(FOREARM[0], FOREARM[1])) * 0.975;
const FP_LEG_GIRTH = 0.72; // slimmer leg cross-section in first person

// Board-local foot anchors (ankle positions; mirrored by stance sign).
const FRONT_FOOT_Z = -0.165;
const BACK_FOOT_Z = 0.178;

// First-person framing offsets (hip anchor pushed back/sideways so the legs
// enter from the lower corners and leave the deck lane readable when looking down).
const FP_BACK_SHIFT = 0.22;
const FP_SIDE_SHIFT = 0.24;

const DOWN = new THREE.Vector3(0, -1, 0);
const UP = new THREE.Vector3(0, 1, 0);

function finite(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

// ---------------------------------------------------------------------------
// RiderBody
// ---------------------------------------------------------------------------

export interface RiderDebug {
  firstPerson: boolean;
  headVisible: boolean;
  hips: [Vec3Like, Vec3Like];
  knees: [Vec3Like, Vec3Like];
  ankles: [Vec3Like, Vec3Like];
  shoulders: [Vec3Like, Vec3Like];
  elbows: [Vec3Like, Vec3Like];
  wrists: [Vec3Like, Vec3Like];
  torso: Vec3Like;
  head: Vec3Like;
  rootPosition: Vec3Like;
  rootQuaternion: { x: number; y: number; z: number; w: number };
  reachErrorLegs: [number, number];
  reachErrorArms: [number, number];
}

/** Optional two-hand pose in camera-facing coordinates. Offsets are relative to
 * the shoulder midpoint in third person, or the eye in first person. */
export interface CarryPose {
  eye: THREE.Vector3;
  orientation: THREE.Quaternion;
  offsets: [THREE.Vector3, THREE.Vector3];
  wrists: [THREE.Vector3, THREE.Vector3];
  /** Optional rigid two-hand prop, rotated relative to the carry frame. */
  propRotation?: THREE.Quaternion;
  headPitch?: number;
  shoulderKick?: number;
}

export class RiderBody {
  private readonly carryOrigin = new THREE.Vector3();
  private readonly carryRotation = new THREE.Quaternion();
  readonly root = new THREE.Group();
  private readonly terry = new TerryRiderModel();

  private readonly torsoGroup = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly legMeshes: THREE.Mesh[] = [];
  private readonly legRoots: THREE.Group[] = [];
  private readonly kneeGroups: THREE.Group[] = [];
  private readonly footGroups: THREE.Group[] = [];
  private readonly armRoots: THREE.Group[] = [];
  private readonly elbowGroups: THREE.Group[] = [];
  private readonly handGroups: THREE.Group[] = [];

  private firstPerson = true;
  private lookDownArmsHidden = false;
  private externalArms = false;

  // --- Physics-based secondary motion (landing bounce + arm/upper-body inertia) ---
  private readonly _torsoSpring = new Spring1D(150, 19, 0, -0.025, 0.06);
  private readonly _handLag = new InertialLag3D(95, 14, 0.055);
  private readonly _ragdoll = new ActiveRagdoll();
  private readonly _ragdollInput: ActiveRagdollInput = {
    bail: 0,
    height: 0,
    velocity: { x: 0, y: 0, z: 0 },
    yaw: 0,
    stance: 1,
  };
  private readonly _accelLocal = { x: 0, y: 0, z: 0 };
  private _prevVelX = 0;
  private _prevVelY = 0;
  private _prevVelZ = 0;
  private _prevLanding = 0;
  private _secondaryInit = false;

  // --- Scratch (zero per-frame allocations) ---------------------------------------
  private readonly _rootPos = new THREE.Vector3();
  private readonly _rootQuat = new THREE.Quaternion();
  private readonly _invRootQuat = new THREE.Quaternion();
  private readonly _flatQuat = new THREE.Quaternion();
  private readonly _flatToRoot = new THREE.Quaternion();
  private readonly _offsetFlat = new THREE.Vector3();
  private readonly _boardPos = new THREE.Vector3();
  private readonly _boardQuat = new THREE.Quaternion();
  private readonly _torsoPos = new THREE.Vector3();
  private readonly _torsoQuat = new THREE.Quaternion();
  private readonly _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _qA = new THREE.Quaternion();
  private readonly _qB = new THREE.Quaternion();
  private readonly _qC = new THREE.Quaternion();
  private readonly _qD = new THREE.Quaternion();
  private readonly _qE = new THREE.Quaternion();
  private readonly _v1 = new THREE.Vector3();
  private readonly _v2 = new THREE.Vector3();
  private readonly _v3 = new THREE.Vector3();
  private readonly _v4 = new THREE.Vector3();
  private readonly _v5 = new THREE.Vector3();
  private readonly _v6 = new THREE.Vector3();
  private readonly _v7 = new THREE.Vector3();
  private readonly _v8 = new THREE.Vector3();
  private readonly _v9 = new THREE.Vector3();
  private readonly _hips: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly _shoulders: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly _footQuats: [THREE.Quaternion, THREE.Quaternion] = [new THREE.Quaternion(), new THREE.Quaternion()];
  private readonly _ikLeg = [createIKResult(), createIKResult()];
  private readonly _ikArm = [createIKResult(), createIKResult()];

  // Debug snapshots (root-local coordinates).
  private readonly dbgHips: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly dbgKnees: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly dbgAnkles: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly dbgShoulders: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly dbgElbows: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly dbgWrists: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly dbgTorso = new THREE.Vector3();
  private readonly dbgHead = new THREE.Vector3();
  private readonly dbgReachLegs: [number, number] = [0, 0];
  private readonly dbgReachArms: [number, number] = [0, 0];

  private readonly contact: BailContact;

  constructor(world?: PhysicsQuery) {
    this.contact = new BailContact(world);
    this.root.name = 'riderRoot';
    this.torsoGroup.name = 'torsoGroup';
    this.torsoGroup.rotation.order = 'YXZ';
    this.headGroup.name = 'headGroup';
    this.headGroup.rotation.order = 'YXZ';
    this.root.add(this.torsoGroup);

    // --- Torso + head + backwards cap (hidden in first person) ----------------------
    this.torsoGroup.add(this.terry.createMesh('terryTorso'));
    this.headGroup.position.set(0, HEAD_PIVOT_LOCAL_Y, 0);
    this.torsoGroup.add(this.headGroup);
    this.headGroup.add(this.terry.createMesh('terryHead'));
    this.headGroup.add(this.terry.createMesh('terryCapBrim'));

    // --- Legs: hip -> knee -> foot (jeans and white sneakers) -------------------------
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 'left' : 'right';
      const suffix = i === 0 ? 'L' : 'R';
      const hip = new THREE.Group();
      hip.name = `leg_${side}`;
      this.root.add(hip);
      this.legRoots.push(hip);
      const thigh = this.terry.createMesh(`terry_thigh${suffix}`);
      hip.add(thigh);
      this.legMeshes.push(thigh);

      const knee = new THREE.Group();
      knee.name = `knee_${side}`;
      knee.position.set(0, -UPPER_LEG[i], 0);
      hip.add(knee);
      this.kneeGroups.push(knee);
      const shin = this.terry.createMesh(`terry_shin${suffix}`);
      knee.add(shin);
      this.legMeshes.push(shin);

      const foot = new THREE.Group();
      foot.name = `foot_${side}`;
      foot.position.set(0, -LOWER_LEG[i], 0);
      knee.add(foot);
      this.footGroups.push(foot);
      foot.add(this.terry.createMesh(`terry_foot${suffix}`));
      foot.add(this.terry.createShoeTop());
    }

    // --- Arms: shoulder -> elbow -> wrist (plaid sleeves + illustrated hands) --------
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 'left' : 'right';
      const suffix = i === 0 ? 'L' : 'R';
      const arm = new THREE.Group();
      arm.name = `arm_${side}`;
      this.root.add(arm);
      this.armRoots.push(arm);
      arm.add(this.terry.createMesh(`terry_upperArm${suffix}`));

      const elbow = new THREE.Group();
      elbow.name = `elbow_${side}`;
      elbow.position.set(0, -UPPER_ARM[i], 0);
      arm.add(elbow);
      this.elbowGroups.push(elbow);
      elbow.add(this.terry.createMesh(`terry_forearm${suffix}`));

      const hand = new THREE.Group();
      hand.name = `hand_${side}`;
      hand.position.set(0, -FOREARM[i], 0);
      elbow.add(hand);
      this.handGroups.push(hand);
      hand.add(this.terry.createMesh(`terry_hand${suffix}`));
    }

    this.applyHeadVisibility();
  }

  setFirstPerson(firstPerson: boolean): void {
    this.firstPerson = firstPerson;
    this.applyHeadVisibility();
  }

  /**
   * Hide the first-person arm sleeves when the player looks steeply down at
   * the board: from this angle the shoulder ends of the sleeves would fill the
   * top of the view, while the deck, legs and shoes deserve a clean read.
   */
  setLookDown(amount: number): void {
    // Slight hysteresis avoids flicker when the head hovers around the threshold.
    const hide = this.firstPerson && (this.lookDownArmsHidden ? amount > 0.42 : amount > 0.6);
    if (hide === this.lookDownArmsHidden) return;
    this.lookDownArmsHidden = hide;
    this.applyArmVisibility();
  }

  setExternalArms(active: boolean): void {
    if (active === this.externalArms) return;
    this.externalArms = active;
    this.applyArmVisibility();
  }

  private applyArmVisibility(): void {
    const visible = !(this.firstPerson && (this.lookDownArmsHidden || this.externalArms));
    for (const arm of this.armRoots) arm.visible = visible;
  }

  isFirstPerson(): boolean {
    return this.firstPerson;
  }

  /** Snapshot of the procedural active-ragdoll bail solver (debug/tests). */
  getRagdollDebug(): ActiveRagdollDebug {
    return this._ragdoll.getDebug();
  }

  private applyHeadVisibility(): void {
    this.headGroup.visible = !this.firstPerson;
    this.applyArmVisibility();
    // Slimmer first-person leg meshes keep the deck lane readable when looking down.
    const legGirth = this.firstPerson ? FP_LEG_GIRTH : 1;
    for (const leg of this.legMeshes) {
      leg.scale.set(legGirth, 1, legGirth);
    }
    // In first person the torso would sit right under the eye and cover the
    // deck, so only the (hidden) head group and the arms/legs stay active.
    for (const child of this.torsoGroup.children) {
      if (child === this.headGroup) continue;
      child.visible = !this.firstPerson;
    }
  }

  reset(): void {
    this.setExternalArms(false);
    this._secondaryInit = false;
    this._prevVelX = 0;
    this._prevVelY = 0;
    this._prevVelZ = 0;
    this._prevLanding = 0;
    this._torsoSpring.reset(0);
    this._handLag.reset();
    this._ragdoll.reset();
    this._accelLocal.x = 0;
    this._accelLocal.y = 0;
    this._accelLocal.z = 0;
    this.root.position.set(0, 0, 0);
    this.root.quaternion.identity();
    this.torsoGroup.position.set(0, BASE_HIP_Y, 0);
    this.torsoGroup.quaternion.identity();
    for (const g of this.legRoots) {
      g.position.set(0, 0, 0);
      g.quaternion.identity();
    }
    for (const g of this.kneeGroups) g.quaternion.identity();
    for (const g of this.footGroups) g.quaternion.identity();
    for (const g of this.armRoots) {
      g.position.set(0, 0, 0);
      g.quaternion.identity();
    }
    for (const g of this.elbowGroups) g.quaternion.identity();
    for (const g of this.handGroups) g.quaternion.identity();
  }

  /**
   * Pose the rider for one frame.
   * @param dt      render delta (for smoothing root/torso-only secondary motion)
   * @param player  interpolated player state (read-only)
   * @param board   interpolated board state (read-only)
   * @param pose    animator pose
   */
  update(dt: number, player: Readonly<PlayerState>, board: Readonly<BoardState>, pose: Readonly<RigPose>, carry?: CarryPose): void {
    const dSec = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 0;
    const pp = player.position;
    const px = finite(pp.x);
    const py = finite(pp.y);
    const pz = finite(pp.z);
    const yaw = finite(player.yaw);

    const s = clamp(pose.stance, -1, 1) >= 0 ? 1 : -1; // hard stance sign
    const sSmooth = pose.stance; // smooth stance for anchors & torso yaw
    const air = pose.air;
    const bail = pose.bail;
    const grab = pose.grab;
    const carve = pose.carve;
    const crouch = pose.crouch;
    const landing = pose.landing;
    const grind = pose.grind;
    const manual = pose.manual;
    const noseManual = pose.manualNose * manual;
    const pushW = clamp01(pose.pushWeight);
    const tuck = pose.tuck;

    // --- Secondary motion: torso landing spring + upper-body / hand inertia ----------
    // The simulation drives the centre of mass; soft upper-body parts lag behind
    // acceleration and absorb landing impulses one beat later (follow-through).
    const pv = player.velocity as Readonly<{ x?: number; y?: number; z?: number }> | undefined;
    const velX = finite(pv?.x ?? 0, 0);
    const velY = finite(pv?.y ?? 0, 0);
    const velZ = finite(pv?.z ?? 0, 0);
    if (!this._secondaryInit) {
      this._secondaryInit = true;
      this._prevVelX = velX;
      this._prevVelY = velY;
      this._prevVelZ = velZ;
      this._prevLanding = landing;
      this._torsoSpring.reset(0);
      this._handLag.reset();
      this._accelLocal.x = 0;
      this._accelLocal.y = 0;
      this._accelLocal.z = 0;
    }
    if (dSec > 0) {
      const ax = clamp((velX - this._prevVelX) / dSec, -24, 24);
      const ay = clamp((velY - this._prevVelY) / dSec, -24, 24);
      const az = clamp((velZ - this._prevVelZ) / dSec, -24, 24);
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      // World acceleration -> rider heading-local (x = right, z = forward).
      this._accelLocal.x = ax * cy - az * sy;
      this._accelLocal.y = ay;
      this._accelLocal.z = -ax * sy - az * cy;
      // Landing compression drives a damped torso dip which settles under the feet.
      const landingJump = landing - this._prevLanding;
      if (landingJump > 0.04) this._torsoSpring.impulse(clamp(landingJump, 0, 1) * 0.85);
      this._torsoSpring.update(dSec, 0);
      const [lagX, lagY, lagZ] = inertialOffset(
        this._accelLocal.x,
        this._accelLocal.y,
        this._accelLocal.z,
        0.0036,
        0.055,
      );
      this._handLag.update(dSec, lagX, lagY, lagZ);
      this._prevVelX = velX;
      this._prevVelY = velY;
      this._prevVelZ = velZ;
      this._prevLanding = landing;
    }

    // --- Active ragdoll (ARC Raiders-inspired physical bail reactions) ---------------
    // Canned sinusoidal swings are replaced by a real angular tumble integrator
    // driven by the bail's velocity, height, bounce and damped ground friction.
    const ragInput = this._ragdollInput;
    ragInput.bail = bail;
    ragInput.height = bail > 0 ? this.contact.height(pp, player.groundNormal) : 0;
    ragInput.velocity.x = velX;
    ragInput.velocity.y = velY;
    ragInput.velocity.z = velZ;
    ragInput.yaw = yaw;
    ragInput.stance = s;
    this._ragdoll.update(dSec, ragInput);
    const ragPitch = this._ragdoll.pitchAngle;
    const ragRoll = this._ragdoll.rollAngle;
    const ragYaw = this._ragdoll.yawAngle;
    const ragArmFlop = this._ragdoll.armFlop;
    const ragLegFlop = this._ragdoll.legFlop;
    const ragBounce = clamp(this._ragdoll.bounce, -0.12, 0.32);

    // --- Board snapshot (sanitized) ---------------------------------------------------
    const bq = board.quaternion;
    const bp = board.position;
    this._boardQuat.set(finite(bq.x), finite(bq.y), finite(bq.z), finite(bq.w, 1));
    if (this._boardQuat.lengthSq() < 1e-8) this._boardQuat.identity();
    else this._boardQuat.normalize();
    this._boardPos.set(finite(bp.x, px), finite(bp.y, py + 0.094), finite(bp.z, pz));

    // --- Root (fall / skew) -------------------------------------------------------------
    const bailSide = -s;
    const settle = bail * THREE.MathUtils.smoothstep(pose.bailTime, 0.1, 0.63);
    const fallSide = Math.sign(ragRoll) || bailSide;
    const rootDrop = bail * (0.19 - ragBounce * 0.22);
    const lateralBail = bailSide * 0.07 * bail;
    const fwdBail = 0.03 * bail;
    this._offsetFlat.set(lateralBail, -rootDrop, fwdBail);

    const rootRoll = carve * 0.155 * (1 - air * 0.6) + bail * lerp(ragRoll, fallSide * 1.48, settle);
    const rootPitch = -bail * lerp(ragPitch, 0.36, settle);
    const rootYawOffset = bail * ragYaw;
    this._flatQuat.setFromAxisAngle(UP, yaw);
    this._rootPos.copy(this._offsetFlat).applyQuaternion(this._flatQuat);
    this._rootPos.x += px;
    this._rootPos.y += py;
    this._rootPos.z += pz;
    this._euler.set(rootPitch, yaw + rootYawOffset, rootRoll, 'YXZ');
    this._rootQuat.setFromEuler(this._euler);
    if (bail > 0) {
      // Rotate about the hips instead of swinging the whole rider around the feet.
      this._v1.set(0, 0.58, 0).applyQuaternion(this._rootQuat);
      this._rootPos.x -= this._v1.x * bail;
      this._rootPos.z -= this._v1.z * bail;
      this._qA.setFromUnitVectors(UP, this.contact.normal);
      this._qB.identity().slerp(this._qA, settle);
      this._rootQuat.premultiply(this._qB);
    }
    this.root.position.copy(this._rootPos);
    this.root.quaternion.copy(this._rootQuat);

    this._invRootQuat.copy(this._rootQuat).invert();
    this._flatToRoot.copy(this._invRootQuat).multiply(this._flatQuat);

    // --- Torso transform ----------------------------------------------------------------
    // First-person framing: nudge the hips slightly behind the camera line and
    // toward the heel side so the legs enter from the lower corner instead of
    // covering the deck, while hands are pulled forward to stay in view. The
    // framing offsets relax back to the anatomical pose for grabs and bails.
    const fp = this.firstPerson ? 1 : 0;
    const fpPose = fp * (1 - clamp01(Math.max(grab, bail)));
    const fpBack = FP_BACK_SHIFT * fpPose;
    const fpSide = -s * FP_SIDE_SHIFT * fpPose;

    let hipDrop =
      0.16 * fpPose +
      crouch * 0.16 +
      pose.charge * 0.03 +
      landing * 0.17 +
      pushW * 0.075 +
      grind * 0.075 +
      manual * 0.035 +
      grab * 0.32 +
      air * (0.03 + tuck * 0.055) +
      pose.feetLift * 0.035 +
      bail * 0.14 -
      pose.pop * 0.045;
    hipDrop = Math.min(hipDrop, BASE_HIP_Y - 0.42);
    // Damped landing spring: torso settles into the compression one beat later.
    hipDrop = Math.min(
      hipDrop + clamp(this._torsoSpring.value, -0.025, 0.06) * (1 - 0.5 * bail),
      BASE_HIP_Y - 0.42,
    );

    const hipX =
      s * 0.012 +
      fpSide -
      carve * 0.03 +
      s * 0.055 * pushW +
      pose.sway * 0.045 * Math.max(grind, manual) +
      pose.grabHand * grab * 0.035;
    const hipZ = 0.01 * pushW + manual * (1 - pose.manualNose) * 0.055 - noseManual * 0.045 + fpBack;
    const hipY =
      BASE_HIP_Y - hipDrop + 0.0026 * Math.sin(pose.time * 1.75) + 0.0014 * Math.sin(pose.time * 3.1 + 0.7);
    this._torsoPos.set(hipX, hipY, hipZ);

    if (carry) this.carryRotation.copy(this._invRootQuat).multiply(carry.orientation);
    const torsoYaw = carry ? this._euler.setFromQuaternion(this.carryRotation, 'YXZ').y - 0.28 :
      -sSmooth * BLADE + s * 0.2 * pushW + s * 0.24 * grind + s * 0.1 * air + s * 0.2 * grab + bail * bailSide * 0.3;
    const torsoPitch =
      0.15 - (carry?.shoulderKick ?? 0) -
      0.17 * fpPose +
      crouch * 0.27 +
      pose.charge * 0.05 +
      landing * 0.22 +
      pushW * 0.1 +
      grind * 0.1 +
      air * (0.06 + tuck * 0.1) +
      grab * 0.42 +
      bail * 0.42 -
      manual * (1 - pose.manualNose) * 0.06 +
      noseManual * 0.1 +
      // Upper-body inertia: lean into acceleration, rock back under braking.
      clamp(this._accelLocal.z * 0.0032 + this._accelLocal.y * 0.0014, -0.055, 0.06) * (1 - 0.7 * fpPose);
    const torsoRoll =
      -pose.grabHand * grab * 0.78 -
      pose.sway * grind * 0.14 +
      pose.sway * manual * 0.16 -
      bail * bailSide * 0.15 -
      clamp(this._accelLocal.x * 0.0034, -0.06, 0.06) * (1 - 0.3 * fpPose);
    this._euler.set(-torsoPitch, torsoYaw, torsoRoll, 'YXZ');
    this._torsoQuat.setFromEuler(this._euler);
    this.torsoGroup.position.copy(this._torsoPos);
    this.torsoGroup.quaternion.copy(this._torsoQuat);
    this.dbgTorso.copy(this._torsoPos);

    // --- Head (hidden in first person) ----------------------------------------------------
    this.headGroup.rotation.y = carry ? 0.28 : -torsoYaw + pose.headYaw * 0.4 - carve * 0.14;
    this.headGroup.rotation.x = clamp(torsoPitch * 0.8 + 0.04 - air * 0.08 + (carry?.headPitch ?? 0), -0.3, 0.65);
    this.headGroup.rotation.z = -torsoRoll * 0.45;
    this.dbgHead.set(0, HEAD_CENTER_LOCAL_Y, 0).applyQuaternion(this._torsoQuat).add(this._torsoPos);

    // --- Hip & shoulder anchors (root-local) ------------------------------------------------
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      // Hip.
      this._v1.set(HIP_X[i], HIP_LOCAL_Y, 0).applyQuaternion(this._torsoQuat).add(this._torsoPos);
      this._hips[i].copy(this._v1);
      this.dbgHips[i].copy(this._v1);
      // Shoulder (with a subtle dip toward a grabbing hand).
      let shX = SHOULDER_X[i];
      let shY = SHOULDER_LOCAL_Y;
      if (grab > 0.001 && side === Math.sign(pose.grabHand)) {
        shX += side * 0.03 * grab;
        shY -= 0.08 * grab;
      }
      this._v2.set(shX, shY, 0).applyQuaternion(this._torsoQuat).add(this._torsoPos);
      this._shoulders[i].copy(this._v2);
      this.dbgShoulders[i].copy(this._v2);
    }

    const fpArm = fp * (1 - clamp01(Math.max(grab, bail)));
    // First-person arm anchors: virtual shoulders at the lower corners of the
    // view (blending back to the anatomical shoulders for grabs / bails).
    if (fpArm > 0.001) {
      for (let i = 0; i < 2; i++) {
        const side = i === 0 ? -1 : 1;
        const vy =
          1.32 -
          0.26 * crouch -
          0.12 * landing -
          0.08 * grind -
          0.04 * manual -
          0.02 * pushW +
          0.03 * air +
          0.004 * Math.sin(pose.time * 1.9 + i * 1.3);
        const vx = side * (0.245 + 0.025 * pose.speedNorm + 0.05 * landing);
        const vz = i === 0 ? -0.1 : -0.085;
        this._v9.set(vx, vy, vz);
        this._shoulders[i].lerp(this._v9, fpArm);
      }
    }

    if (carry) {
      if (this.firstPerson) {
        this.carryOrigin.copy(carry.eye).sub(this._rootPos).applyQuaternion(this._invRootQuat);
        for (let i = 0; i < 2; i++) {
          this._shoulders[i].set(i ? 0.25 : -0.19, -0.29, -0.11).applyQuaternion(this.carryRotation).add(this.carryOrigin);
        }
      } else {
        this.carryOrigin.addVectors(this._shoulders[0], this._shoulders[1]).multiplyScalar(0.5);
        // Shift the prop as a unit before IK, rather than letting the solver
        // shorten one arm independently and peel its hand off the prop.
        if (carry.propRotation) {
          for (let i = 0; i < 2; i++) {
            this._v1.copy(carry.offsets[i]).applyQuaternion(this.carryRotation).add(this.carryOrigin).sub(this._shoulders[i]);
            const distance = this._v1.length();
            const reach = (UPPER_ARM[i] + FOREARM[i]) * 0.96;
            if (distance > reach) this.carryOrigin.addScaledVector(this._v1, reach / distance - 1);
          }
        }
      }
    }

    // --- Legs -----------------------------------------------------------------------------
    const follow = (board.separated ? 0 : 1) * clamp01(1 - Math.max(pose.feetLift, bail));
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const isFront = side === -s;
      const upperLeg = UPPER_LEG[i];
      const lowerLeg = LOWER_LEG[i];
      const axBoard = (isFront ? -0.026 : -0.018) * sSmooth;
      const azBoard = isFront ? FRONT_FOOT_Z : BACK_FOOT_Z;
      const deckLocalTop = deckTopSurfaceY(axBoard, azBoard);
      // Height above the player's ground reference (deck top + ankle joint).
      const nominalAnkleY = deckLocalTop + ANKLE_H;
      // Board-local height: board origin sits at the deck-top centre.
      const boardAnkleY = deckLocalTop - DECK_BASE_TOP_Y + ANKLE_H;

      // Flat-frame nominal anchor â†’ root-local.
      this._v1.set(axBoard, nominalAnkleY, azBoard).sub(this._offsetFlat).applyQuaternion(this._flatToRoot);
      // Board-following anchor â†’ root-local.
      this._v2
        .set(axBoard, boardAnkleY, azBoard)
        .applyQuaternion(this._boardQuat)
        .add(this._boardPos)
        .sub(this._rootPos)
        .applyQuaternion(this._invRootQuat);
      this._v3.copy(this._v1).lerp(this._v2, follow);

      // Tuck / lift off the deck.
      const liftBase = pose.feetLift * 0.075 + air * tuck * 0.04;
      this._v3.y += liftBase;
      this._v3.z += (0 - azBoard) * 0.07 * (air * tuck + pose.feetLift);

      // Flip flick on the front foot.
      let flickPitch = 0;
      let flickYaw = 0;
      let flickRoll = 0;
      if (isFront && pose.flipPush > 0.001) {
        const push = pose.flipPush;
        this._v3.x += sSmooth * 0.078 * push;
        this._v3.z += (pose.flickDir < 0 ? -0.02 : 0.014) * push;
        this._v3.y += (pose.flickDir < 0 ? 0.004 : 0.02) * push;
        if (pose.flickDir < 0) {
          // Kickflip: toes flick down off the toe edge.
          flickPitch = -0.42 * push;
          flickYaw = 0.2 * push * s;
          flickRoll = -0.16 * push * s;
        } else {
          // Heelflip: heel kicks out, toes pull up.
          flickPitch = 0.34 * push;
          flickYaw = -0.24 * push * s;
          flickRoll = 0.22 * push * s;
        }
      }
      // Shove scoop on the back foot.
      if (!isFront && pose.shovePush > 0.001) {
        const sp = pose.shovePush;
        this._v3.z += 0.036 * sp;
        this._v3.y += 0.018 * sp;
        this._v3.x -= sSmooth * 0.015 * sp;
        flickPitch += -0.28 * sp;
        flickRoll += 0.12 * sp * s;
      }
      // Air tuck plantarflex.
      flickPitch += -0.16 * air * tuck;

      // Foot orientation â†’ stored in _footQuats[i] (root-local).
      const baseYaw = isFront ? -sSmooth * (Math.PI / 2 - 0.24) : -sSmooth * (Math.PI / 2 - 0.08);
      const fq = this._footQuats[i];
      this._qA.setFromAxisAngle(UP, baseYaw);
      // nominal in root-local
      this._qB.copy(this._flatToRoot).multiply(this._qA);
      // deck-following in root-local
      this._qC.copy(this._invRootQuat).multiply(this._boardQuat).multiply(this._qA);
      fq.copy(this._qB).slerp(this._qC, follow);
      // Local flick / scoop / tuck rotation.
      if (flickPitch !== 0 || flickYaw !== 0 || flickRoll !== 0) {
        this._euler.set(flickPitch, flickYaw, flickRoll, 'YXZ');
        this._qD.setFromEuler(this._euler);
        fq.multiply(this._qD);
      }

      // Push override (back foot only) in flat frame.
      if (!isFront && pushW > 0.001) {
        this._v4.set(pose.pushFootX, pose.pushFootY, pose.pushFootZ).sub(this._offsetFlat).applyQuaternion(this._flatToRoot);
        this._v3.lerp(this._v4, pushW);
        this._euler.set(pose.pushFootPitch, pose.pushFootYaw, 0, 'YXZ');
        this._qD.setFromEuler(this._euler);
        this._qE.copy(this._flatToRoot).multiply(this._qD);
        fq.slerp(this._qE, pushW);
      }

      // Bail override (feet fly off the deck and sprawl near the tumble).
      if (bail > 0.001) {
        this._v4.copy(this._hips[i]);
        this._v4.x += -s * 0.06 + side * 0.05;
        this._v4.y -= 0.42 + (isFront ? 0.02 : 0.16) * settle;
        this._v4.x -= side * 0.07 * settle;
        this._v4.z += (isFront ? -0.16 : 0.18) + (isFront ? -1 : 1) * 0.05 * clamp(ragLegFlop, 0, 1.4);
        this._v3.lerp(this._v4, bail);
        const byaw = baseYaw + (isFront ? 0.45 : -0.3) * s;
        this._qD.setFromAxisAngle(UP, byaw);
        this._qE.copy(this._flatToRoot).multiply(this._qD);
        fq.slerp(this._qE, bail);
      }

      // Knee pole: third person tracks over the toes, a touch forward, and
      // flares out during tucks/grabs. First person bows the knees out toward
      // the heel side so the legs frame the deck from the side instead of
      // covering the board and sneakers in the downward look view.
      const tpPoleX = sSmooth * (0.85 + 0.28 * grab + 0.16 * tuck);
      const tpPoleZ = (isFront ? -0.3 : 0.02) - (isFront ? 0 : 0.32 * pushW) - 0.2 * air * tuck;
      const fpPoleX = -sSmooth;
      const fpPoleZ = isFront ? -0.25 : -0.1;
      const poleX = tpPoleX * (1 - fp) + fpPoleX * fp;
      const poleY = 0.12;
      const poleZ = tpPoleZ * (1 - fp) + fpPoleZ * fp;
      this._v4.set(poleX, poleY, poleZ);
      if (settle) this._v4.lerp(this._v5.set(0.12 * side, 0, -1), settle);

      const ik = solveTwoBoneIK(this._hips[i], this._v3, this._v4, upperLeg, lowerLeg, this._ikLeg[i]);

      // Apply to bone groups.
      const joint = this._v5.set(ik.joint.x, ik.joint.y, ik.joint.z);
      const end = this._v6.set(ik.end.x, ik.end.y, ik.end.z);
      this._v7.copy(joint).sub(this._hips[i]); // hip â†’ knee
      if (this._v7.lengthSq() < 1e-10) this._v7.set(0, -1, 0);
      this._v7.normalize();
      this._v8.copy(end).sub(joint); // knee â†’ ankle
      if (this._v8.lengthSq() < 1e-10) this._v8.set(0, -1, 0);
      this._v8.normalize();

      this._qA.setFromUnitVectors(DOWN, this._v7); // upper orientation
      this._qB.setFromUnitVectors(DOWN, this._v8); // lower orientation
      this._qC.copy(this._qA).invert().multiply(this._qB); // knee local
      this._qD.copy(this._qB).invert().multiply(fq); // foot local

      this.legRoots[i].position.copy(this._hips[i]);
      this.legRoots[i].quaternion.copy(this._qA);
      this.kneeGroups[i].quaternion.copy(this._qC);
      this.footGroups[i].quaternion.copy(this._qD);

      this.dbgKnees[i].set(ik.joint.x, ik.joint.y, ik.joint.z);
      this.dbgAnkles[i].set(ik.end.x, ik.end.y, ik.end.z);
      this.dbgReachLegs[i] = ik.targetDistance - ik.reach;
    }

    // --- Arms -------------------------------------------------------------------------------
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const upperArm = UPPER_ARM[i];
      const forearm = FOREARM[i];
      // Base relaxed-forward arm offset (root-local, relative to the shoulder).
      // First person uses looser, more extended arms that enter from the bottom
      // corners of the view; third person uses bent, relaxed elbows.
      let ox: number;
      let oy: number;
      let oz: number;
      if (fp > 0) {
        // Relaxed hands sit lower and wider toward the bottom corners instead
        // of splaying in the centre of the view.
        ox = side < 0 ? -0.105 : 0.11;
        oy = -0.12;
        oz = side < 0 ? -0.4 : -0.39;
      } else {
        ox = side < 0 ? -0.2 : 0.18;
        oy = side < 0 ? -0.25 : -0.23;
        oz = side < 0 ? -0.31 : -0.34;
      }

      // Speed: arms rise & widen slightly.
      ox += side * 0.045 * pose.speedNorm;
      oy += 0.03 * pose.speedNorm;

      // Carve: arm on the lean side opens out for balance.
      const outSame = side < 0 ? Math.max(0, carve) : Math.max(0, -carve);
      const outOpp = side < 0 ? Math.max(0, -carve) : Math.max(0, carve);
      ox += side * (0.34 * outSame + 0.03 * outOpp);
      oy += 0.12 * outSame + 0.035 * outOpp;
      oz += -0.12 * outSame - 0.06 * outOpp;

      // Push arm counter-swing.
      const swing = pose.armSwing;
      if (side < 0) {
        oy += 0.11 * swing;
        oz += -0.08 * swing;
      } else {
        oy += -0.04 * swing;
        oz += 0.07 * swing;
      }

      // Crouch / charge / landing / air.
      ox -= side * 0.02 * crouch;
      oy -= 0.06 * crouch;
      oz -= 0.03 * pose.charge;
      ox += side * 0.13 * landing;
      oy += 0.06 * landing;
      oz -= 0.02 * landing;
      ox += side * 0.14 * air;
      oy += 0.14 * air;
      oz -= 0.02 * air;

      // Clamp reach (keep a small elbow bend).
      const len = Math.hypot(ox, oy, oz);
      if (len > MAX_ARM_REACH) {
        const k = MAX_ARM_REACH / len;
        ox *= k;
        oy *= k;
        oz *= k;
      }

      // Grind: wide see-saw balance arms.
      if (grind > 0.001) {
        const gx = side * 0.43 + pose.sway * 0.045;
        const gy = -0.05 - side * pose.sway * 0.1;
        const gz = side < 0 ? -0.14 : -0.18;
        ox = lerp(ox, gx, grind);
        oy = lerp(oy, gy, grind);
        oz = lerp(oz, gz, grind);
      }
      // Manual: medium-wide balance arms.
      if (manual > 0.001) {
        const mx = side * 0.31 + pose.sway * 0.04;
        const my = -0.02 - side * pose.sway * 0.12;
        const mz = side < 0 ? -0.21 : -0.24;
        ox = lerp(ox, mx, manual);
        oy = lerp(oy, my, manual);
        oz = lerp(oz, mz, manual);
      }

      // Target = shoulder + offset, plus inertial hand lag (arms trail behind
      // acceleration and swing forward when the skater brakes or lands).
      this._v3.copy(this._shoulders[i]);
      this._v3.x += ox;
      this._v3.y += oy;
      this._v3.z += oz;
      const lagWeight =
        (fp > 0 ? 0.72 : 1) * (1 - clamp01(Math.max(grab, bail))) * (0.7 + 0.3 * clamp01(pose.speedNorm));
      this._v3.x += this._handLag.x * lagWeight;
      this._v3.y += this._handLag.y * lagWeight;
      this._v3.z += this._handLag.z * lagWeight;

      // Elbow pole.
      let pxE = side * 0.85;
      let pyE = -0.45;
      let pzE = 0.55;
      const raised = Math.max(grind, manual, air * 0.6, landing * 0.5);
      pyE = lerp(pyE, -0.65, clamp01(raised));
      pzE = lerp(pzE, 0.34, clamp01(raised));

      // Grab overrides.
      if (grab > 0.001) {
        if (side === Math.sign(pose.grabHand)) {
          const isMelon = pose.grabHand === -s;
          const bx = (isMelon ? -s : s) * 0.084;
          const bz = isMelon ? -0.02 : 0.02;
          const by = deckTopSurfaceY(bx, bz) - DECK_BASE_TOP_Y + 0.092;
          this._v4
            .set(bx, by, bz)
            .applyQuaternion(this._boardQuat)
            .add(this._boardPos)
            .sub(this._rootPos)
            .applyQuaternion(this._invRootQuat);
          this._v3.lerp(this._v4, grab);
          pxE = lerp(pxE, side * 0.95, grab);
          pyE = lerp(pyE, 0.28, grab);
          pzE = lerp(pzE, 0.32, grab);
        } else {
          this._v4.copy(this._shoulders[i]);
          this._v4.x += side * 0.4;
          this._v4.y += 0.14;
          this._v4.z += -0.06;
          this._v3.lerp(this._v4, grab);
        }
      }

      // Bail override: arms fling out and down to brace against the tumble;
      // the active-ragdoll spring adds a small physical flop offset.
      if (bail > 0.001) {
        const flop = clamp(ragArmFlop, 0, 1.4);
        this._v4.copy(this._shoulders[i]);
        this._v4.x += side * (0.4 + 0.05 * flop);
        this._v4.y -= 0.34 - 0.03 * flop;
        this._v4.z += -0.1;
        if (side === -fallSide) {
          // The lower arm braces before folding forward under the shoulder.
          this._v4.x -= side * 0.39 * settle;
          this._v4.y += 0.26 * settle;
          this._v4.z -= 0.35 * settle;
        }
        this._v3.lerp(this._v4, bail);
        pxE = lerp(pxE, side * (0.9 + 0.1 * flop), bail);
        pyE = lerp(pyE, 0.02 * flop, bail);
        pzE = lerp(pzE, 0.35, bail);
      }

      if (carry) {
        this._v3.copy(carry.offsets[i]).applyQuaternion(this.carryRotation).add(this.carryOrigin);
        this._v5.set(side * 0.55, -1, 0.1).applyQuaternion(this.carryRotation);
      } else this._v5.set(pxE, pyE, pzE);
      const ik = solveTwoBoneIK(this._shoulders[i], this._v3, this._v5, upperArm, forearm, this._ikArm[i]);

      // Apply arm bones.
      this._v6.set(ik.joint.x, ik.joint.y, ik.joint.z).sub(this._shoulders[i]);
      if (this._v6.lengthSq() < 1e-10) this._v6.set(0, -1, 0);
      this._v6.normalize();
      this._v7.set(ik.end.x, ik.end.y, ik.end.z).sub(this._v5.set(ik.joint.x, ik.joint.y, ik.joint.z));
      if (this._v7.lengthSq() < 1e-10) this._v7.set(0, -1, 0);
      this._v7.normalize();

      this._qA.setFromUnitVectors(DOWN, this._v6);
      this._qB.setFromUnitVectors(DOWN, this._v7);
      this.armRoots[i].position.copy(this._shoulders[i]);
      this.armRoots[i].quaternion.copy(this._qA);
      this._qC.copy(this._qA).invert().multiply(this._qB);
      this.elbowGroups[i].quaternion.copy(this._qC);
      // Hand: continues the forearm; the grabbing hand curls in toward the deck edge.
      this.handGroups[i].quaternion.identity();
      if (carry) {
        carry.wrists[i].copy(ik.end).applyQuaternion(this._rootQuat).add(this._rootPos);
        this._qE.setFromAxisAngle(this._v9.set(1, 0, 0), Math.PI / 2);
        const hand = this.handGroups[i].quaternion.copy(this._qB).invert().multiply(this.carryRotation);
        if (carry.propRotation) hand.multiply(carry.propRotation);
        hand.multiply(this._qE);
      } else if (grab > 0.001 && side === Math.sign(pose.grabHand)) {
        this._euler.set(-0.35 * grab, 0, 0, 'YXZ');
        this._qE.setFromEuler(this._euler);
        this.handGroups[i].quaternion.multiply(this._qE);
      }
      this.dbgElbows[i].set(ik.joint.x, ik.joint.y, ik.joint.z);
      this.dbgWrists[i].set(ik.end.x, ik.end.y, ik.end.z);
      this.dbgReachArms[i] = ik.targetDistance - ik.reach;
    }
    if (bail > 0) this.contact.resolve(this.root, pp, ragInput.height, settle);
  }

  getDebug(): RiderDebug {
    return {
      firstPerson: this.firstPerson,
      headVisible: this.headGroup.visible,
      hips: [vec(this.dbgHips[0]), vec(this.dbgHips[1])],
      knees: [vec(this.dbgKnees[0]), vec(this.dbgKnees[1])],
      ankles: [vec(this.dbgAnkles[0]), vec(this.dbgAnkles[1])],
      shoulders: [vec(this.dbgShoulders[0]), vec(this.dbgShoulders[1])],
      elbows: [vec(this.dbgElbows[0]), vec(this.dbgElbows[1])],
      wrists: [vec(this.dbgWrists[0]), vec(this.dbgWrists[1])],
      torso: vec(this.dbgTorso),
      head: vec(this.dbgHead),
      rootPosition: vec(this.root.position),
      rootQuaternion: {
        x: this.root.quaternion.x,
        y: this.root.quaternion.y,
        z: this.root.quaternion.z,
        w: this.root.quaternion.w,
      },
      reachErrorLegs: [this.dbgReachLegs[0], this.dbgReachLegs[1]],
      reachErrorArms: [this.dbgReachArms[0], this.dbgReachArms[1]],
    };
  }

  dispose(): void {
    this.terry.dispose();
    this.root.clear();
    this.torsoGroup.clear();
  }
}

function vec(v: THREE.Vector3): Vec3Like {
  return { x: v.x, y: v.y, z: v.z };
}
