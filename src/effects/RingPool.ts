import * as THREE from 'three';

/**
 * Pooled expanding ground rings for landing impacts and clean-landing flashes.
 *
 * Every slot owns a mesh + material (materials are cheap basic materials and
 * allow per-ring colour, opacity and blending), while the unit RingGeometry is
 * shared across the pool. Slots are allocated at the ultra size once; runtime
 * capacity scales with quality, and the cursor overwrites the oldest ring when
 * the budget is full so fresh landings never disappear.
 */
export class RingPool {
  readonly group: THREE.Group;

  private readonly max: number;
  private capacityValue: number;
  private activeCountValue = 0;
  private cursor = 0;
  private disposed = false;

  private readonly geometry: THREE.RingGeometry;
  private readonly meshes: THREE.Mesh[] = [];
  private readonly materials: THREE.MeshBasicMaterial[] = [];
  private readonly active: Uint8Array;
  private readonly ageArr: Float32Array;
  private readonly lifeArr: Float32Array;
  private readonly startRadius: Float32Array;
  private readonly endRadius: Float32Array;
  private readonly baseAlpha: Float32Array;

  constructor(max: number) {
    this.max = Math.max(1, Math.floor(max));
    this.capacityValue = this.max;
    this.geometry = new THREE.RingGeometry(0.82, 1.0, 44);
    this.geometry.name = 'fx-ring-geometry';

    this.active = new Uint8Array(this.max);
    this.ageArr = new Float32Array(this.max);
    this.lifeArr = new Float32Array(this.max);
    this.startRadius = new Float32Array(this.max);
    this.endRadius = new Float32Array(this.max);
    this.baseAlpha = new Float32Array(this.max);

    this.group = new THREE.Group();
    this.group.name = 'fx-rings';

    for (let i = 0; i < this.max; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        depthTest: true,
        side: THREE.DoubleSide,
        blending: THREE.NormalBlending,
        toneMapped: true,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      material.name = `fx-ring-material-${i}`;
      material.fog = false;

      const mesh = new THREE.Mesh(this.geometry, material);
      mesh.name = `fx-ring-${i}`;
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      this.group.add(mesh);
      this.meshes.push(mesh);
      this.materials.push(material);
    }
  }

  get activeCount(): number {
    return this.activeCountValue;
  }

  get capacity(): number {
    return this.capacityValue;
  }

  get maxCount(): number {
    return this.max;
  }

  /**
   * Start an expanding ring at world position (x, y, z). `startRadius` and
   * `endRadius` are metres; colours are linear RGB.
   */
  spawn(
    x: number,
    y: number,
    z: number,
    startRadius: number,
    endRadius: number,
    life: number,
    r: number,
    g: number,
    b: number,
    alpha: number,
    additive: boolean,
  ): boolean {
    if (this.disposed || this.capacityValue <= 0) return false;

    let slot = -1;
    for (let k = 0; k < this.capacityValue; k++) {
      const probe = (this.cursor + k) % this.capacityValue;
      if (!this.active[probe]) {
        slot = probe;
        break;
      }
    }
    if (slot < 0) {
      // Budget full: recycle the next slot in round-robin order.
      slot = this.cursor % this.capacityValue;
      if (!this.active[slot]) this.activeCountValue++;
    } else {
      this.activeCountValue++;
    }
    this.cursor = (slot + 1) % this.capacityValue;

    const material = this.materials[slot];
    const mesh = this.meshes[slot];
    const blending = additive ? THREE.AdditiveBlending : THREE.NormalBlending;
    if (material.blending !== blending) {
      material.blending = blending;
      material.needsUpdate = true;
    }
    material.color.setRGB(r, g, b);
    material.opacity = 0;

    this.active[slot] = 1;
    this.ageArr[slot] = 0;
    this.lifeArr[slot] = Math.max(0.05, life);
    this.startRadius[slot] = Math.max(0, startRadius);
    this.endRadius[slot] = Math.max(0, endRadius);
    this.baseAlpha[slot] = Math.max(0, alpha);

    mesh.position.set(x, y, z);
    mesh.scale.set(this.startRadius[slot], this.startRadius[slot], 1);
    mesh.visible = true;
    return true;
  }

  update(dt: number): void {
    if (this.disposed) return;
    if (this.activeCountValue <= 0) return;
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;

    for (let i = 0; i < this.max; i++) {
      if (!this.active[i]) continue;
      const age = this.ageArr[i] + step;
      const life = this.lifeArr[i];
      if (age >= life) {
        this.deactivate(i);
        continue;
      }
      this.ageArr[i] = age;
      const t = age / life;
      const inv = 1 - t;
      const ease = 1 - inv * inv;
      const radius =
        this.startRadius[i] + (this.endRadius[i] - this.startRadius[i]) * ease;
      const fadeIn = Math.min(1, 0.25 + t * 12);
      const fadeOut = Math.pow(inv, 1.5);
      const opacity = this.baseAlpha[i] * fadeIn * fadeOut;

      const mesh = this.meshes[i];
      mesh.scale.set(radius, radius, 1);
      this.materials[i].opacity = opacity < 0 ? 0 : opacity > 1 ? 1 : opacity;
    }
  }

  setCapacity(cap: number): void {
    if (this.disposed) return;
    const next = Math.max(
      0,
      Math.min(this.max, Math.floor(Number.isFinite(cap) ? cap : this.max)),
    );
    this.capacityValue = next;
    if (next <= 0) {
      this.deactivateAll();
      return;
    }
    for (let i = next; i < this.max; i++) {
      if (this.active[i]) this.deactivate(i);
    }
    this.cursor = this.cursor % next;
  }

  reset(): void {
    if (this.disposed) return;
    this.deactivateAll();
    this.cursor = 0;
  }

  dispose(): void {
    if (this.disposed) return;
    this.deactivateAll();
    this.disposed = true;
    this.geometry.dispose();
    for (const material of this.materials) material.dispose();
    this.group.removeFromParent();
    this.group.clear();
  }

  private deactivate(i: number): void {
    if (!this.active[i]) return;
    this.active[i] = 0;
    this.activeCountValue = Math.max(0, this.activeCountValue - 1);
    const mesh = this.meshes[i];
    mesh.visible = false;
    this.materials[i].opacity = 0;
  }

  private deactivateAll(): void {
    for (let i = 0; i < this.max; i++) {
      if (!this.active[i]) continue;
      this.active[i] = 0;
      this.meshes[i].visible = false;
      this.materials[i].opacity = 0;
    }
    this.activeCountValue = 0;
  }
}
