/**
 * GRIPTAPE — PlayerRig: procedural skateboard + Terry rider model (first/third person).
 *
 * Public contract (docs/CONTRACTS.md):
 *   readonly group: THREE.Group
 *   constructor()
 *   setColors(colors: PlayerColors)
 *   getColors(): Readonly<Required<PlayerColors>>
 *   setVisible(visible: boolean)
 *   reset()
 *   update(dt, player, board, alpha?)
 *   dispose()
 *
 * Extra optional helpers (documented for Game integration):
 *   setFirstPerson(firstPerson: boolean)  // default true; false shows head+cap for replay/orbit cameras
 *   isFirstPerson(): boolean
 *   isVisible(): boolean
 *   getDebugState(): RigDebugState        // tests / tuning overlay
 *
 * The rig owns a self-contained material/texture set (no import from
 * src/rendering) and is safe to construct in node (no document/canvas).
 *
 * Transform contract notes for the integrator:
 * - `PlayerState.position` is the ground reference point; the rider body is
 *   oriented by `player.yaw` (never by board flip/shove rotation).
 * - `BoardState.position` is the board centre ≈ `player.position + BOARD.rideHeight`.
 *   The board model's local origin is the deck-top centre, with trucks/wheels
 *   hanging ~0.094 m below it, so the wheels land on the reference ground when
 *   the controller follows that convention. `BoardState.quaternion` is applied
 *   verbatim; `flipAngle`/`shoveAngle` are never re-applied.
 * - First person is the default. Call `setFirstPerson(false)` for replay/orbit
 *   cameras to reveal the head + cap; the body's first-person framing shifts
 *   relax automatically in third person.
 * Owner: rig agent (src/player/**, src/animation/**).
 */
import * as THREE from 'three';
import type { BoardState, PhysicsQuery, PlayerState, Quat, Vec3 } from '../contracts';
import { TrickAnimator, type RigPose } from '../animation/TrickAnimator';
import type { ActiveRagdollDebug } from '../animation/activeRagdoll';
import { BoardModel } from './BoardModel';
import { RiderBody, type CarryPose, type RiderDebug } from './RiderBody';
import { PlayerMaterials } from './PlayerMaterials';
import { DEFAULT_PLAYER_COLORS, resolveColors, type PlayerColors, type ResolvedPlayerColors } from './colors';

export type { PlayerColors } from './colors';
export { DEFAULT_PLAYER_COLORS } from './colors';

export interface RigDebugState {
  meshCount: number;
  texturesActive: boolean;
  firstPerson: boolean;
  headVisible: boolean;
  groupVisible: boolean;
  boardPosition: Vec3;
  boardQuaternion: Quat;
  boardSteer: number;
  boardBob: number;
  wheelSpin: number;
  pose: RigPose;
  rider: RiderDebug;
  colors: ResolvedPlayerColors;
  disposed: boolean;
}

export class PlayerRig {
  /** Scene root for the whole rig (world-space transforms applied internally). */
  readonly group = new THREE.Group();

  private readonly materials: PlayerMaterials;
  private readonly animator = new TrickAnimator();
  private readonly board: BoardModel;
  private readonly rider: RiderBody;
  private colors: ResolvedPlayerColors;
  private visible = true;
  private firstPerson = true;
  private disposed = false;

  constructor(world?: PhysicsQuery) {
    this.group.name = 'playerRig';
    this.colors = { ...DEFAULT_PLAYER_COLORS };
    this.materials = new PlayerMaterials(this.colors);
    this.board = new BoardModel(this.materials);
    this.rider = new RiderBody(world);
    this.group.add(this.board.group);
    this.group.add(this.rider.root);
  }

  /** Merge a partial palette over the current colors, updating all materials/textures. */
  setColors(colors: PlayerColors): void {
    if (this.disposed) return;
    const next = resolveColors(colors, this.colors);
    this.colors = next;
    this.materials.setColors(next);
  }

  /** Returns a defensive copy of the resolved palette. */
  getColors(): Readonly<ResolvedPlayerColors> {
    return { ...this.colors };
  }

  setVisible(visible: boolean): void {
    this.visible = !!visible;
    this.group.visible = this.visible;
  }

  isVisible(): boolean {
    return this.visible;
  }

  /**
   * Optional helper: default true hides the rider's head/cap (first-person
   * camera never sees it). Call `setFirstPerson(false)` while in replay/title
   * orbit cameras so the full silhouette (with cap) is shown.
   */
  setFirstPerson(firstPerson: boolean): void {
    this.firstPerson = !!firstPerson;
    this.rider.setFirstPerson(this.firstPerson);
  }

  isFirstPerson(): boolean {
    return this.firstPerson;
  }

  /** A camera-local hand rig replaces just Terry's arms, leaving the deck and feet visible. */
  setExternalArms(active: boolean): void {
    this.rider.setExternalArms(active);
  }

  /**
   * Optional framing hint from the camera rig: 0 = looking ahead, 1 = staring
   * straight down at the board. When steeply down in first person the arm
   * sleeves tuck out of view so the deck, legs and shoes read clearly.
   */
  setLookDown(amount: number): void {
    if (this.disposed) return;
    this.rider.setLookDown(Number.isFinite(amount) ? Math.max(0, Math.min(1, amount)) : 0);
  }

  /** Debug snapshot of the active-ragdoll bail integrator. */
  getRagdollDebug(): ActiveRagdollDebug {
    return this.rider.getRagdollDebug();
  }

  /** Reset all procedural animation state and internal transforms (colors kept). */
  reset(): void {
    if (this.disposed) return;
    this.animator.reset();
    this.board.reset();
    this.rider.reset();
  }

  /**
   * Consumes simulation snapshots only (never mutates player/board).
   * `alpha` is accepted for API symmetry; snapshots are already interpolated.
   */
  update(dt: number, player: Readonly<PlayerState>, board: Readonly<BoardState>, alpha?: number, carry?: CarryPose): void {
    if (this.disposed) return;
    void alpha;
    const pose = this.animator.update(dt, player, board);
    this.board.update(dt, player, board, pose);
    this.rider.update(dt, player, board, pose, carry);
  }

  /** Snapshot for tests and debug tooling (allocates; do not call per frame). */
  getDebugState(): RigDebugState {
    let meshCount = 0;
    this.group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) meshCount++;
    });
    return {
      meshCount,
      texturesActive: this.materials.hasTextures(),
      firstPerson: this.firstPerson,
      headVisible: this.rider.getDebug().headVisible,
      groupVisible: this.group.visible,
      boardPosition: { x: this.board.group.position.x, y: this.board.group.position.y, z: this.board.group.position.z },
      boardQuaternion: {
        x: this.board.group.quaternion.x,
        y: this.board.group.quaternion.y,
        z: this.board.group.quaternion.z,
        w: this.board.group.quaternion.w,
      },
      boardSteer: this.board.steer,
      boardBob: this.board.bob,
      wheelSpin: this.board.wheelSpin,
      pose: { ...this.animator.pose },
      rider: this.rider.getDebug(),
      colors: { ...this.colors },
      disposed: this.disposed,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.board.dispose();
    this.rider.dispose();
    this.materials.dispose();
    this.group.clear();
  }
}
