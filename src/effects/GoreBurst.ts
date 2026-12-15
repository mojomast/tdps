import * as THREE from 'three';
import type { Vec3 } from '../contracts';

const CAPACITY = 640;
const BLOOD = [0x8e001c, 0xf20b2c, 0xb90021, 0x65001b, 0xe5001e].map(c => new THREE.Color(c));
const FLESH = new THREE.Color(0xff7464);
const UP = new THREE.Vector3(0, 1, 0);

/** A single draw call for flying ink streaks, tumbling chunks and pavement stains. */
export class GoreBurst {
  private readonly mesh = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1), new THREE.MeshBasicMaterial({ toneMapped: false }), CAPACITY,
  );
  private readonly pool = Array.from({ length: CAPACITY }, () => ({
    p: new THREE.Vector3(), v: new THREE.Vector3(), floor: 0, size: 0, life: 0, chunk: false, angle: 0,
    color: BLOOD[0],
  }));
  private readonly pose = new THREE.Object3D();
  private readonly axis = new THREE.Vector3();
  private cursor = 0;
  private active = false;

  constructor(parent: THREE.Object3D) {
    this.mesh.name = 'combat:gore';
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    parent.add(this.mesh);
  }

  burst(feet: Vec3, height: number, heavy: boolean) {
    this.active = true;
    const n = heavy ? 100 : 44;
    for (let i = 0; i < n; i++) {
      const d = this.pool[this.cursor];
      this.cursor = (this.cursor + 1) % CAPACITY;
      const angle = Math.random() * 2 * Math.PI;
      const speed = (0.4 + Math.random() ** 2 * 5) * (heavy ? 1.25 : 1);
      const x = Math.sin(angle), z = Math.cos(angle);
      d.floor = feet.y + 0.018 + Math.random() * 0.008;
      d.p.set(feet.x + x * 0.29, feet.y + height + Math.random() * 0.5 - 0.25, feet.z + z * 0.29);
      d.v.set(x * speed, Math.random() * (heavy ? 10 : 8) - 2, z * speed);
      d.chunk = i % 7 === 0;
      d.size = (0.033 + Math.random() * 0.06) * (d.chunk ? 1.85 : 1);
      d.color = i % 14 === 0 ? FLESH : BLOOD[i % BLOOD.length];
      d.angle = angle;
      d.life = 5 + Math.random() * 5;
    }
  }

  update(dt: number) {
    if (!this.active) return;
    const pose = this.pose;
    let count = 0;
    for (const d of this.pool) {
      if (d.life <= 0 || (d.life -= dt) <= 0) continue;
      const size = d.size * Math.min(1, d.life);
      if (d.p.y > d.floor) {
        d.v.y -= 19 * dt;
        d.p.addScaledVector(d.v, dt);
      }
      if (d.p.y <= d.floor) {
        d.p.y = d.floor;
        pose.rotation.set(0, d.angle, 0);
        if (d.chunk) pose.scale.set(size, size * 0.55, size * 1.4);
        else pose.scale.set(size * 2, 0.014, size * 3.6);
      } else if (d.chunk) {
        pose.rotation.set(d.life * 9, d.angle, d.life * 12);
        pose.scale.set(size, size * 1.5, size * 0.8);
      } else {
        pose.quaternion.setFromUnitVectors(UP, this.axis.copy(d.v).normalize());
        pose.scale.set(size, size * (1 + 0.48 * d.v.length()), size);
      }
      pose.position.copy(d.p);
      pose.updateMatrix();
      this.mesh.setMatrixAt(count, pose.matrix);
      this.mesh.setColorAt(count++, d.color);
    }
    this.mesh.count = count;
    this.active = count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  clear() {
    this.mesh.count = 0;
    this.active = false;
    for (const d of this.pool) d.life = 0;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}
