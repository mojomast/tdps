import * as THREE from 'three';
import type { BoardState, PlayerState } from '../contracts';
import { clamp, clamp01, damp, wrapAngle } from '../core/math';
import type { CarryPose } from '../player/RiderBody';
import { updateWeaponModel } from './models/weaponModels';
import type { WeaponViewModel } from './viewmodel';

interface CarryState {
  reloading: boolean;
  reloadProgress: number;
  charge: number;
}

/** Borrows the fitted viewmodel mesh; geometry, finish and lifetime stay with the viewmodel. */
export class OperationCarry {
  readonly group = new THREE.Group();
  private readonly rotation = new THREE.Quaternion();
  private readonly pose: CarryPose = {
    eye: new THREE.Vector3(), orientation: new THREE.Quaternion(), propRotation: this.rotation,
    offsets: [new THREE.Vector3(), new THREE.Vector3()], wrists: [new THREE.Vector3(), new THREE.Vector3()],
  };
  private readonly left = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly angles = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly animation = { firing: 0, recoil: 0, charge: 0 };
  private model: THREE.Group | null = null;
  private phase = 0;
  private aim = 0;
  private bank = 0;
  private lift = 0;
  private swap = 0;
  private yaw = 0;

  constructor(parent: THREE.Group, private readonly viewmodel: WeaponViewModel) {
    this.group.name = 'operationCarry';
    this.group.visible = false;
    parent.add(this.group);
  }

  /** Before PlayerRig.update: express both wrist targets in one shoulder-relative frame. */
  prepare(dt: number, camera: THREE.Camera, player: PlayerState, board: BoardState,
    aiming: boolean, pulse: number, state: CarryState | null): CarryPose | undefined {
    if (player.mode === 'bail') return this.hide();
    const model = this.viewmodel.setCarryMount(this.group);
    if (!model) return this.hide();
    const d = clamp(dt, 0, 0.1);
    this.angles.setFromQuaternion(camera.quaternion, 'YXZ');
    const pitch = clamp(this.angles.x, -0.85, 0.75);
    const yaw = this.angles.y;
    if (this.model !== model) {
      if (this.model) this.swap = 1;
      else this.yaw = yaw;
      this.model = model;
      this.viewmodel.copyHandAnchors(this.left, this.right);
      // Terry's hand pivots sit at the wrist; the camera gloves pivot at the palm.
      this.left.x -= 0.022;
      this.left.z += 0.064;
      this.right.x += 0.022;
      this.right.z += 0.064;
    }
    this.group.visible = true;
    const speed = clamp01(player.speed / 12);
    const turn = d > 0 ? clamp(wrapAngle(yaw - this.yaw) / (3 * d), -1, 1) : 0;
    this.yaw = yaw;
    this.phase += d * (2.2 + speed * 5);
    const air = player.mode === 'air';
    const balance = player.mode === 'grind' || player.mode === 'manual' ? player.balance : 0;
    const trick = board.activeTrickId ? Math.sin((board.flipProgress + board.shoveProgress) * Math.PI * 2) : 0;
    this.bank += (turn * 0.16 - balance * 0.25 + trick * 0.24 - this.bank) * damp(10, d);
    this.lift += ((air ? 0.055 : -0.02 * speed) - 0.065 * player.landingCompression - this.lift) * damp(14, d);
    this.aim += ((aiming ? 1 : 0) - this.aim) * damp(15, d);
    const reload = state?.reloading ? Math.sin(Math.PI * clamp01(state.reloadProgress)) : 0;
    const swap = Math.sin(this.swap * Math.PI * 0.5);
    this.swap = Math.max(0, this.swap - d / 0.36);
    const aim = this.aim * (1 - reload) * (1 - swap);
    const sway = 1 - aim * 0.72;
    const bob = Math.sin(this.phase) * (player.pushing ? 0.021 : 0.007) * sway;
    const kick = clamp01(pulse) ** 2;
    this.pose.shoulderKick = 0.072 * kick;
    this.pose.headPitch = 0.56 * pitch - 0.18 * reload;
    this.pose.orientation.setFromEuler(this.angles.set(0, yaw, 0));
    this.rotation.setFromEuler(this.angles.set(
      pitch * (0.68 + 0.32 * aim) - 0.13 * (1 - aim) + 0.21 * kick - 0.42 * swap + 0.21 * reload + bob,
      0.26 * (1 - aim) + 0.32 * reload - 0.21 * swap - this.bank * 0.35 * sway,
      -0.1 * (1 - aim) + 0.67 * reload - 0.46 * swap + this.bank * sway + 0.08 * kick,
    ));
    const [left, right] = this.pose.offsets;
    right.set(0.138 - 0.046 * aim + 0.035 * swap + bob,
      -0.19 + 0.125 * aim + this.lift * sway + bob + 0.035 * kick - 0.08 * reload - 0.12 * swap,
      -0.19 - 0.035 * aim + 0.048 * kick + 0.035 * reload + 0.045 * swap);
    left.subVectors(this.left, this.right).applyQuaternion(this.rotation).add(right);
    this.animation.firing = clamp01(pulse);
    this.animation.recoil = kick;
    this.animation.charge = state?.charge ?? 0;
    updateWeaponModel(model, d, this.animation);
    return this.pose;
  }

  /** After IK, follow the actual solved wrist even on hard landings. */
  update(): void {
    if (!this.group.visible) return;
    this.group.quaternion.copy(this.pose.orientation).multiply(this.rotation);
    this.group.position.copy(this.right).applyQuaternion(this.group.quaternion).negate().add(this.pose.wrists[1]);
  }

  hide(): undefined {
    if (this.model) {
      this.viewmodel.setCarryMount(null);
      // Don't replay accumulated first-person impulses on the next camera cut.
      this.viewmodel.reset();
      this.model = null;
    }
    this.group.visible = false;
    this.aim = this.swap = this.bank = this.lift = 0;
    return undefined;
  }

  dispose(): void {
    this.hide();
    this.group.removeFromParent();
  }
}
