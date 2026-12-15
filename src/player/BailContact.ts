import * as THREE from 'three';
import type { PhysicsQuery, Vec3 } from '../contracts';

const down = { x: 0, y: -1, z: 0 };
const up = new THREE.Vector3(0, 1, 0);

/** Pose-space contact solver. Only runs during a wipeout. The controller owns
 * the skid path; a correction here must never change its velocity or score. */
export class BailContact {
  private readonly probe = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private readonly center = new THREE.Vector3();
  private readonly surface = new THREE.Vector3();
  private readonly wall = new THREE.Vector3();
  private readonly meshes: THREE.Mesh[] = [];
  readonly normal = new THREE.Vector3(0, 1, 0);

  constructor(private readonly world?: PhysicsQuery) {}

  height(p: Vec3, fallback: Vec3) {
    this.probe.copy(p).y += 0.4;
    const hit = this.world?.raycast(this.probe, down, 4);
    if (hit && hit.normal.y > 0.35) {
      this.normal.copy(hit.normal).normalize();
      return Math.max(0, p.y - hit.point.y);
    }
    this.normal.copy(fallback.y > 0.35 ? fallback : up).normalize();
    return this.world ? 4 : 0;
  }

  // Minimum projection of a rigid mesh on a world plane. Transform the plane
  // once, then scan the local vertex buffer without allocating per vertex.
  private clearance(mesh: THREE.Mesh, n: Vec3, point: Vec3) {
    const m = mesh.matrixWorld.elements;
    const x = n.x * m[0] + n.y * m[1] + n.z * m[2];
    const y = n.x * m[4] + n.y * m[5] + n.z * m[6];
    const z = n.x * m[8] + n.y * m[9] + n.z * m[10];
    const a = mesh.geometry.attributes.position.array;
    let min = Infinity;
    for (let i = 0; i < a.length; i += 3) min = Math.min(min, a[i] * x + a[i + 1] * y + a[i + 2] * z);
    return min + (m[12] - point.x) * n.x + (m[13] - point.y) * n.y + (m[14] - point.z) * n.z;
  }

  resolve(root: THREE.Group, p: Vec3, height: number, settle: number) {
    if (!this.meshes.length) root.traverse(o => { if (o instanceof THREE.Mesh) this.meshes.push(o); });
    root.updateMatrixWorld(true);
    this.wall.set(0, 0, 0);
    // Sweep towards the end of each extended limb from the safe skid centre.
    if (this.world) for (const mesh of this.meshes) {
      this.center.copy(mesh.geometry.boundingSphere!.center).applyMatrix4(mesh.matrixWorld);
      this.probe.set(p.x, Math.max(p.y + 0.24, this.center.y), p.z);
      this.dir.subVectors(this.center, this.probe).y = 0;
      const dist = this.dir.length();
      if (dist < 0.12) continue;
      const hit = this.world.raycast(this.probe, this.dir.normalize(), dist + mesh.geometry.boundingSphere!.radius);
      if (!hit || Math.abs(hit.normal.y) > 0.35) continue;
      const depth = 0.012 - this.clearance(mesh, hit.normal, hit.point) - this.wall.dot(hit.normal);
      if (depth > 0) this.wall.addScaledVector(hit.normal, depth);
    }
    if (this.wall.lengthSq()) {
      root.position.x += this.wall.x;
      root.position.z += this.wall.z;
      root.updateMatrixWorld(true);
    }
    let lift = -Infinity;
    for (const mesh of this.meshes) {
      this.center.copy(mesh.geometry.boundingSphere!.center).applyMatrix4(mesh.matrixWorld);
      this.probe.set(this.center.x, p.y + 1.15, this.center.z);
      const hit = this.world?.raycast(this.probe, down, 2.8);
      if (this.world && (!hit || hit.normal.y < 0.35)) continue;
      const normal = hit?.normal ?? this.normal;
      this.surface.copy(hit?.point ?? p);
      lift = Math.max(lift, (0.009 - this.clearance(mesh, normal, this.surface)) / normal.y);
    }
    // Separate immediately; only settle downward once the rider has landed.
    if (Number.isFinite(lift)) root.position.y += lift > 0 ? lift : Math.max(-0.55, lift) * settle * THREE.MathUtils.smoothstep(0.15 - height, 0, 0.15);
  }
}
