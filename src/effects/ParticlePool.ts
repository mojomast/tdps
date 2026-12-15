import * as THREE from 'three';
import {
  createParticleMaterial,
  type ParticleKind,
  type ParticleTextures,
} from './particleTextures';

/** Camera basis (world-space right/up vectors) used to orient streak sprites. */
export interface CameraBasis {
  rx: number;
  ry: number;
  rz: number;
  ux: number;
  uy: number;
  uz: number;
}

/**
 * Reusable scratch description of one particle. Emitters fill a single
 * preallocated instance and hand it to `ParticlePool.spawn`, which copies the
 * values into typed arrays immediately — no per-particle objects are created.
 */
export interface ParticleSpawn {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
  g: number;
  b: number;
  size0: number;
  size1: number;
  life: number;
  alpha: number;
  /** Downward acceleration in m/s² (negative values drift upwards). */
  gravity: number;
  /** Linear velocity damping coefficient (1/s). */
  drag: number;
  /** Restitution against `floorY` in 0..1; 0 disables bouncing. */
  bounce: number;
  floorY: number;
  /** Initial screen-space streak angle (radians, refreshed from velocity). */
  angle: number;
}

export function createParticleSpawn(): ParticleSpawn {
  return {
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    r: 1,
    g: 1,
    b: 1,
    size0: 0.1,
    size1: 0.1,
    life: 0.5,
    alpha: 1,
    gravity: 0,
    drag: 0,
    bounce: 0,
    floorY: -1e9,
    angle: 0,
  };
}

export interface ParticlePoolOptions {
  name: string;
  kind: ParticleKind;
  /** Maximum capacity (ultra quality). Runtime capacity is capped separately. */
  max: number;
  textures: ParticleTextures;
  /** Fraction of lifetime spent fading in (0 = starts at full alpha). */
  fadeInFrac?: number;
  /** Exponent applied to remaining-life fraction when fading out. */
  fadePower?: number;
  renderOrder?: number;
}

/**
 * Fixed-capacity, structure-of-arrays particle pool rendered as THREE.Points.
 *
 * Buffers are allocated once at the maximum (ultra) size and never resized;
 * `setCapacity` enforces the current quality budget without reallocating GPU
 * resources. A free-list makes spawn O(1) and guarantees the active count can
 * never exceed the configured capacity.
 */
export class ParticlePool {
  readonly points: THREE.Points;
  readonly max: number;

  private capacityValue: number;
  private activeCountValue = 0;
  private freeTop: number;
  private disposed = false;

  private readonly streak: boolean;
  private readonly fadeInFrac: number;
  private readonly fadePower: number;

  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly colorAttr: THREE.BufferAttribute;
  private readonly sizeAttr: THREE.BufferAttribute;
  private readonly alphaAttr: THREE.BufferAttribute;
  private readonly angleAttr: THREE.BufferAttribute | null;

  // GPU-backed attribute arrays.
  private readonly posBuf: Float32Array;
  private readonly colBuf: Float32Array;
  private readonly sizeBuf: Float32Array;
  private readonly alphaBuf: Float32Array;
  private readonly angleBuf: Float32Array;

  // CPU simulation state.
  private readonly velBuf: Float32Array;
  private readonly startSize: Float32Array;
  private readonly endSize: Float32Array;
  private readonly baseAlpha: Float32Array;
  private readonly lifeArr: Float32Array;
  private readonly maxLifeArr: Float32Array;
  private readonly gravityArr: Float32Array;
  private readonly dragArr: Float32Array;
  private readonly bounceArr: Float32Array;
  private readonly floorArr: Float32Array;
  private readonly angleArr: Float32Array;
  private readonly free: Int32Array;

  constructor(options: ParticlePoolOptions) {
    const max = Math.max(1, Math.floor(options.max));
    this.max = max;
    this.capacityValue = max;
    this.freeTop = max;
    this.streak = options.kind === 'streak';
    this.fadeInFrac = options.fadeInFrac ?? 0;
    this.fadePower = options.fadePower ?? 1.2;

    this.posBuf = new Float32Array(max * 3);
    this.colBuf = new Float32Array(max * 3);
    this.sizeBuf = new Float32Array(max);
    this.alphaBuf = new Float32Array(max);
    this.angleBuf = new Float32Array(max);

    this.velBuf = new Float32Array(max * 3);
    this.startSize = new Float32Array(max);
    this.endSize = new Float32Array(max);
    this.baseAlpha = new Float32Array(max);
    this.lifeArr = new Float32Array(max);
    this.maxLifeArr = new Float32Array(max);
    this.gravityArr = new Float32Array(max);
    this.dragArr = new Float32Array(max);
    this.bounceArr = new Float32Array(max);
    this.floorArr = new Float32Array(max);
    this.angleArr = new Float32Array(max);
    this.free = new Int32Array(max);
    // Pop order yields 0, 1, 2, ... so fresh pools fill from the lowest index.
    for (let i = 0; i < max; i++) this.free[i] = max - 1 - i;

    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.posBuf, 3).setUsage(THREE.DynamicDrawUsage);
    this.colorAttr = new THREE.BufferAttribute(this.colBuf, 3).setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(this.sizeBuf, 1).setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(this.alphaBuf, 1).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('aColor', this.colorAttr);
    this.geometry.setAttribute('aSize', this.sizeAttr);
    this.geometry.setAttribute('aAlpha', this.alphaAttr);

    if (this.streak) {
      this.angleAttr = new THREE.BufferAttribute(this.angleBuf, 1).setUsage(THREE.DynamicDrawUsage);
      this.geometry.setAttribute('aAngle', this.angleAttr);
    } else {
      this.angleAttr = null;
    }
    this.geometry.setDrawRange(0, max);

    this.material = createParticleMaterial(options.kind, options.textures);
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.name = options.name;
    this.points.frustumCulled = false;
    this.points.renderOrder = options.renderOrder ?? 5;
    this.points.visible = false;
  }

  get activeCount(): number {
    return this.activeCountValue;
  }

  get capacity(): number {
    return this.capacityValue;
  }

  /**
   * Spawn one particle from the scratch description. Returns the slot index or
   * -1 when the pool is at capacity (the particle is simply dropped).
   */
  spawn(s: ParticleSpawn): number {
    if (this.disposed) return -1;
    if (this.activeCountValue >= this.capacityValue || this.freeTop <= 0) return -1;

    const i = this.free[--this.freeTop];
    const i3 = i * 3;

    this.posBuf[i3] = s.x;
    this.posBuf[i3 + 1] = s.y;
    this.posBuf[i3 + 2] = s.z;
    this.velBuf[i3] = s.vx;
    this.velBuf[i3 + 1] = s.vy;
    this.velBuf[i3 + 2] = s.vz;
    this.colBuf[i3] = s.r;
    this.colBuf[i3 + 1] = s.g;
    this.colBuf[i3 + 2] = s.b;

    const size0 = Math.max(0, s.size0);
    const size1 = Math.max(0, s.size1);
    const life = Math.max(0.001, s.life);
    const alpha = Math.max(0, s.alpha);

    this.startSize[i] = size0;
    this.endSize[i] = size1;
    this.sizeBuf[i] = size0;
    this.baseAlpha[i] = alpha;
    // Dust fades in from zero; sparks/glow start bright immediately.
    this.alphaBuf[i] = this.fadeInFrac > 0 ? 0 : alpha;
    this.lifeArr[i] = life;
    this.maxLifeArr[i] = life;
    this.gravityArr[i] = s.gravity;
    this.dragArr[i] = s.drag;
    this.bounceArr[i] = Math.max(0, Math.min(1, s.bounce));
    this.floorArr[i] = s.floorY;
    this.angleArr[i] = s.angle;
    this.angleBuf[i] = s.angle;

    this.activeCountValue++;
    this.points.visible = true;
    this.markDirty();
    return i;
  }

  /**
   * Advance all live particles and refresh the GPU attribute arrays.
   * `pointScale` is half the drawing-buffer height in pixels (matches
   * THREE.PointsMaterial size attenuation).
   */
  update(dt: number, basis: CameraBasis | null, pointScale: number): void {
    if (this.disposed) return;
    this.material.uniforms.uScale.value = pointScale;
    if (this.activeCountValue <= 0) {
      this.points.visible = false;
      return;
    }

    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const hasBasis =
      basis !== null &&
      Number.isFinite(basis.rx + basis.ry + basis.rz + basis.ux + basis.uy + basis.uz);

    for (let i = 0; i < this.max; i++) {
      let remaining = this.lifeArr[i];
      if (remaining <= 0) continue;
      remaining -= step;
      if (remaining <= 0) {
        this.killSlot(i);
        continue;
      }
      this.lifeArr[i] = remaining;

      const i3 = i * 3;
      if (step > 0) {
        let vx = this.velBuf[i3];
        let vy = this.velBuf[i3 + 1];
        let vz = this.velBuf[i3 + 2];

        const drag = this.dragArr[i];
        if (drag > 0) {
          const damp = 1 / (1 + drag * step);
          vx *= damp;
          vy *= damp;
          vz *= damp;
        }
        vy -= this.gravityArr[i] * step;

        let x = this.posBuf[i3] + vx * step;
        let y = this.posBuf[i3 + 1] + vy * step;
        let z = this.posBuf[i3 + 2] + vz * step;

        const bounce = this.bounceArr[i];
        if (bounce > 0 && vy < 0) {
          const floor = this.floorArr[i];
          if (y < floor) {
            y = floor;
            vy = -vy * bounce;
            vx *= 0.72;
            vz *= 0.72;
            if (vy < 0.3) vy = 0;
          }
        }

        this.velBuf[i3] = vx;
        this.velBuf[i3 + 1] = vy;
        this.velBuf[i3 + 2] = vz;
        this.posBuf[i3] = x;
        this.posBuf[i3 + 1] = y;
        this.posBuf[i3 + 2] = z;

        if (this.angleAttr !== null && hasBasis && basis !== null) {
          const sp2 = vx * vx + vy * vy + vz * vz;
          if (sp2 > 0.02) {
            const screenX = vx * basis.rx + vy * basis.ry + vz * basis.rz;
            const screenY = vx * basis.ux + vy * basis.uy + vz * basis.uz;
            const screenAngle = Math.atan2(screenY, screenX);
            this.angleArr[i] = screenAngle;
            this.angleBuf[i] = screenAngle;
          }
        }
      }

      const frac = remaining / this.maxLifeArr[i];
      const ageT = 1 - frac;
      let env = Math.pow(frac, this.fadePower);
      if (this.fadeInFrac > 0) env *= Math.min(1, ageT / this.fadeInFrac);
      this.alphaBuf[i] = this.baseAlpha[i] * env;

      const grow = 1 - frac * frac;
      this.sizeBuf[i] = this.startSize[i] + (this.endSize[i] - this.startSize[i]) * grow;
    }

    this.points.visible = this.activeCountValue > 0;
    // Always flag the buffers: particles that died this frame were zeroed in
    // killSlot() and must be uploaded even if the pool is now empty.
    this.markDirty();
  }

  /** Change the runtime particle budget. Excess live particles are culled. */
  setCapacity(cap: number): void {
    if (this.disposed) return;
    const next = Math.max(
      0,
      Math.min(this.max, Math.floor(Number.isFinite(cap) ? cap : this.max)),
    );
    this.capacityValue = next;
    if (this.activeCountValue > next) {
      let i = this.max - 1;
      while (this.activeCountValue > next && i >= 0) {
        if (this.lifeArr[i] > 0) this.killSlot(i);
        i--;
      }
      this.points.visible = this.activeCountValue > 0;
      this.markDirty();
    }
  }

  /** Remove every live particle and zero the attribute buffers. */
  reset(): void {
    if (this.disposed) return;
    this.lifeArr.fill(0);
    this.posBuf.fill(0);
    this.velBuf.fill(0);
    this.colBuf.fill(0);
    this.sizeBuf.fill(0);
    this.alphaBuf.fill(0);
    this.angleBuf.fill(0);
    this.freeTop = this.max;
    for (let i = 0; i < this.max; i++) this.free[i] = this.max - 1 - i;
    this.activeCountValue = 0;
    this.points.visible = false;
    this.markDirty();
  }

  dispose(): void {
    if (this.disposed) return;
    this.reset();
    this.disposed = true;
    this.geometry.dispose();
    this.material.dispose();
    this.points.removeFromParent();
  }

  private killSlot(i: number): void {
    if (this.lifeArr[i] <= 0) return;
    this.lifeArr[i] = 0;
    this.alphaBuf[i] = 0;
    this.sizeBuf[i] = 0;
    this.free[this.freeTop++] = i;
    this.activeCountValue--;
  }

  private markDirty(): void {
    this.posAttr.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    if (this.angleAttr !== null) this.angleAttr.needsUpdate = true;
  }
}
