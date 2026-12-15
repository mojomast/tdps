import * as THREE from 'three';
import type { PlayerState } from '../contracts';
import type { CarryPose } from '../player/RiderBody';
import type { Pursuit } from './Pursuit';

function piece(parent: THREE.Group, shape: THREE.BufferGeometry, color: number, x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(shape, new THREE.MeshStandardMaterial({ color, roughness: 0.55 }));
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function makeDouble() {
  const model = new THREE.Group();
  model.name = 'Hunted:Double';
  const ink = 0x1e2233, coral = 0xed4925, teal = 0x0c9394, gold = 0xffbf3c;
  piece(model, new THREE.BoxGeometry(0.09, 0.105, 0.26), teal, 0, 0.037, 0.044).rotation.x = 0.22;
  piece(model, new THREE.BoxGeometry(0.1, 0.123, 0.045), ink, 0, 0.012, 0.18);
  piece(model, new THREE.BoxGeometry(0.118, 0.118, 0.21), ink, 0, 0.074, -0.12);
  piece(model, new THREE.BoxGeometry(0.125, 0.077, 0.24), coral, 0, 0.043, -0.324);
  for (const x of [-0.034, 0.034]) {
    piece(model, new THREE.CylinderGeometry(0.033, 0.033, 0.57, 14), 0x364156, x, 0.112, -0.48).rotation.x = Math.PI / 2;
    for (const z of [-0.26, -0.69, -0.747]) {
      piece(model, new THREE.CylinderGeometry(0.037, 0.037, 0.026, 14), z === -0.69 ? gold : ink, x, 0.112, z).rotation.x = Math.PI / 2;
    }
  }
  piece(model, new THREE.BoxGeometry(0.125, 0.055, 0.08), gold, 0, 0.082, -0.132);
  piece(model, new THREE.BoxGeometry(0.032, 0.025, 0.048), coral, 0, 0.151, -0.715);
  return model;
}

function makeBottle() {
  const model = new THREE.Group();
  model.name = 'Hunted:Bottle';
  piece(model, new THREE.CylinderGeometry(0.054, 0.057, 0.2, 14), 0x13826f, 0, 0.02, 0);
  piece(model, new THREE.CylinderGeometry(0.055, 0.058, 0.085, 14), 0xffc548, 0, 0.04, 0);
  piece(model, new THREE.CylinderGeometry(0.023, 0.054, 0.055, 14), 0x13826f, 0, 0.146, 0);
  piece(model, new THREE.CylinderGeometry(0.024, 0.024, 0.085, 14), 0x15a584, 0, 0.214, 0);
  const flame = new THREE.Mesh(new THREE.OctahedronGeometry(0.053), new THREE.MeshBasicMaterial({ color: 0xff8c1a }));
  flame.position.y = 0.306;
  model.add(flame);
  return { model, flame };
}

export class CarryView {
  readonly group = new THREE.Group();
  private readonly gun = makeDouble();
  private readonly bottle = makeBottle();
  private readonly dots = new THREE.InstancedMesh(new THREE.SphereGeometry(0.05, 6, 5), new THREE.MeshBasicMaterial({ color: 0xffed93 }), 34);
  private readonly target = new THREE.Mesh(new THREE.RingGeometry(0.48, 0.59, 32), new THREE.MeshBasicMaterial({ color: 0xffc430, side: THREE.DoubleSide }));
  private readonly pose: CarryPose = {
    eye: new THREE.Vector3(), orientation: new THREE.Quaternion(),
    offsets: [new THREE.Vector3(), new THREE.Vector3()], wrists: [new THREE.Vector3(), new THREE.Vector3()],
  };
  private readonly matrix = new THREE.Matrix4();
  private readonly temp = new THREE.Vector3();
  private readonly release = new THREE.Quaternion();
  private lastFlight: Pursuit['flight'] = null;
  private holding = false;
  private throwing = false;

  constructor(private readonly run: Pursuit) {
    this.dots.frustumCulled = false;
    this.target.rotation.x = -Math.PI / 2;
    this.group.add(this.gun, this.bottle.model, this.dots, this.target);
  }

  /** Before IK: choose the two wrist targets. The rider supplies the solved positions. */
  prepare(camera: THREE.Camera, first: boolean, player: PlayerState): CarryPose | undefined {
    const run = this.run;
    this.holding = player.mode !== 'bail';
    if (!this.holding) return;
    const [left, right] = this.pose.offsets;
    this.pose.eye.copy(camera.position);
    this.pose.orientation.copy(camera.quaternion);
    this.throwing = run.aiming || !!run.flight;
    const bounce = run.blast ? Math.exp(-15 * run.blast.age) : 0;
    const sway = Math.sin(run.time * 5) * 0.008;
    right.set((first ? 0.158 : 0.09) + 0.009 * Math.sin(run.time * 2.5),
      (first ? -0.255 : -0.18) + sway + 0.035 * bounce, (first ? -0.277 : -0.145) + 0.055 * bounce);
    left.copy(right).add(this.temp.set(-0.09, 0.005 + bounce * 0.045, -0.255));
    if (this.throwing) {
      const age = run.flight?.age ?? 0;
      const swing = THREE.MathUtils.smoothstep(age, 0, 0.16);
      const follow = run.flight ? 1 - THREE.MathUtils.smoothstep(age / run.flight.arc.duration, 0.44, 1) : 1;
      left.lerp(this.temp.set(-0.31 - 0.09 * swing, first ? -0.43 : -0.17, -0.34 + 0.16 * swing), follow);
      right.lerp(this.temp.set(0.31 - swing * 0.18, (first ? -0.2 : 0.23) + sway + 0.12 * Math.sin(swing * Math.PI) - 0.13 * swing,
        first ? -0.38 - swing * 0.18 : 0.11 - swing * 0.55), follow);
    }
    return this.pose;
  }

  update() {
    const { preview, flight, aiming, time } = this.run;
    const { wrists, orientation } = this.pose;
    const { model, flame } = this.bottle;
    this.gun.visible = this.holding && !this.throwing;
    if (this.gun.visible) {
      this.gun.quaternion.copy(orientation);
      this.gun.rotateY(0.22);
      this.gun.rotateX(this.run.blast ? 0.16 * Math.exp(-15 * this.run.blast.age) : 0);
      this.gun.position.set(0, -0.015, -0.072).applyQuaternion(orientation).add(wrists[1]);
    }
    model.visible = !!flight || (aiming && this.holding);
    flame.scale.y = 1.7 + 0.48 * Math.sin(time * 33);
    if (aiming || flight) {
      model.position.set(-0.014, 0.024, -0.086).applyQuaternion(orientation).add(wrists[1]);
      model.quaternion.copy(orientation);
      model.rotateZ(-0.18);
    }
    if (flight) {
      // Keep the release orientation even if Terry turns to look away mid-toss.
      if (flight !== this.lastFlight) this.release.copy(model.quaternion);
      const pts = flight.arc.points;
      const t = flight.age / flight.arc.duration;
      const f = t * (pts.length - 1), i = Math.floor(f);
      this.temp.copy(pts[i]).lerp(pts[i + 1], f - i);
      model.position.lerp(this.temp, this.holding ? THREE.MathUtils.smoothstep(flight.age, 0, 0.14) : 1);
      model.quaternion.copy(this.release);
      model.rotateX(-t * Math.PI * 3);
      model.rotateZ(t * 2);
    }
    this.lastFlight = flight;
    this.dots.visible = this.target.visible = !!preview;
    if (preview) {
      const pts = preview.points;
      const firstDot = Math.min(3, pts.length);
      this.dots.count = pts.length - firstDot;
      for (let i = firstDot; i < pts.length; i++) {
        const p = pts[i];
        this.dots.setMatrixAt(i - firstDot, this.matrix.makeTranslation(p.x, p.y, p.z));
      }
      this.dots.instanceMatrix.needsUpdate = true;
      this.target.position.copy(pts[pts.length - 1]).y += 0.065;
      this.target.scale.setScalar(1 + Math.sin(time * 10) * 0.09);
    }
  }

  dispose() { this.dots.dispose(); }
}
