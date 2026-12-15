import * as THREE from 'three';
import { SPEED_LINE_COLOR } from './palette';
import { EFFECTS_MAX_SPEED_LINES, type EffectsQualityConfig } from './quality';

/**
 * Camera-space speed streaks for high-speed flow.
 *
 * The streaks live in a single LineSegments object that is transformed into
 * camera space every frame (matrix = inverse(group.world) * camera.world) while
 * vertex positions are generated in camera-local coordinates. They sit in an
 * annulus around the screen centre (inner radius ≥ 0.64 in NDC), so the centre
 * of the view always stays clear. Lines are thin (1 px), warmed toward the
 * golden-hour sun colour and additively blended at low strength.
 *
 * Requires a camera (setCamera or passed to update); without one, speed lines
 * are skipped entirely. Disabled on low quality.
 */

const SPEED_START = 10;
const SPEED_STRONG = 15;

/** 0 below 10 m/s, ramps to ~0.55 at 15 m/s, then strengthens above 15 m/s. */
export function speedLineIntensity(speed: number): number {
  if (!Number.isFinite(speed) || speed <= SPEED_START) return 0;
  const fast = Math.min(1, (speed - SPEED_START) / 5);
  const veryFast = Math.min(1, (speed - SPEED_STRONG) / 7);
  return Math.min(1, fast * 0.55 + veryFast * 0.45);
}

export class SpeedLines {
  readonly object: THREE.LineSegments;

  private readonly max: number;
  private capacityValue: number;
  private activeCountValue = 0;
  private spawnAcc = 0;
  private disposed = false;

  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.LineBasicMaterial;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly colAttr: THREE.BufferAttribute;

  private readonly posBuf: Float32Array;
  private readonly colBuf: Float32Array;

  private readonly alive: Uint8Array;
  private readonly ageArr: Float32Array;
  private readonly lifeArr: Float32Array;
  private readonly angleArr: Float32Array;
  private readonly radiusArr: Float32Array;
  private readonly radialSpeedArr: Float32Array;
  private readonly depthArr: Float32Array;
  private readonly lengthArr: Float32Array;
  private readonly strengthArr: Float32Array;

  private rngState = 0x51ed270b;
  private readonly tmpInverse = new THREE.Matrix4();
  private readonly tmpLocal = new THREE.Matrix4();

  constructor(max: number = EFFECTS_MAX_SPEED_LINES) {
    this.max = Math.max(1, Math.floor(max));
    this.capacityValue = this.max;

    this.posBuf = new Float32Array(this.max * 6);
    this.colBuf = new Float32Array(this.max * 6);
    this.alive = new Uint8Array(this.max);
    this.ageArr = new Float32Array(this.max);
    this.lifeArr = new Float32Array(this.max);
    this.angleArr = new Float32Array(this.max);
    this.radiusArr = new Float32Array(this.max);
    this.radialSpeedArr = new Float32Array(this.max);
    this.depthArr = new Float32Array(this.max);
    this.lengthArr = new Float32Array(this.max);
    this.strengthArr = new Float32Array(this.max);

    this.geometry = new THREE.BufferGeometry();
    this.geometry.name = 'fx-speed-lines-geometry';
    this.posAttr = new THREE.BufferAttribute(this.posBuf, 3).setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.colBuf, 3).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('color', this.colAttr);
    this.geometry.setDrawRange(0, this.max * 2);

    this.material = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.material.name = 'fx-speed-lines-material';
    this.material.fog = false;

    this.object = new THREE.LineSegments(this.geometry, this.material);
    this.object.name = 'fx-speed-lines';
    this.object.frustumCulled = false;
    this.object.renderOrder = 100;
    this.object.matrixAutoUpdate = false;
    this.object.visible = false;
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
   * Advance and draw speed streaks for this frame.
   * @param dt Frame delta in seconds.
   * @param speed Player speed in m/s.
   * @param camera Active camera (already positioned for this frame) or null.
   * @param config Current quality config.
   */
  update(
    dt: number,
    speed: number,
    camera: THREE.Camera | null,
    config: EffectsQualityConfig,
  ): void {
    if (this.disposed) return;
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;

    for (let i = 0; i < this.max; i++) {
      if (!this.alive[i]) continue;
      this.ageArr[i] += step;
      if (this.ageArr[i] >= this.lifeArr[i]) this.killLine(i);
    }

    if (
      camera === null ||
      this.capacityValue <= 0 ||
      config.speedLines <= 0 ||
      config.speedLineOpacity <= 0
    ) {
      this.spawnAcc = 0;
      this.deactivateAll();
      return;
    }

    const speedSafe = Number.isFinite(speed) ? Math.max(0, speed) : 0;
    const intensity = speedLineIntensity(speedSafe);
    if (intensity > 0.005 && step > 0) {
      const rate = 5 + 14 * intensity;
      this.spawnAcc = Math.min(this.spawnAcc + rate * step, 3);
      let spawned = 0;
      while (this.spawnAcc >= 1 && spawned < 3) {
        this.spawnAcc -= 1;
        if (this.spawnLine(intensity)) {
          spawned++;
        } else {
          this.spawnAcc = 0;
          break;
        }
      }
    } else if (intensity <= 0.005) {
      this.spawnAcc = 0;
    }

    camera.updateWorldMatrix(true, false);
    const pe = camera.projectionMatrix.elements;
    const p0 = Number.isFinite(pe[0]) && Math.abs(pe[0]) > 1e-6 ? pe[0] : 1;
    const p5 = Number.isFinite(pe[5]) && Math.abs(pe[5]) > 1e-6 ? pe[5] : 1;
    const invP0 = 1 / p0;
    const invP5 = 1 / p5;

    const opacity = config.speedLineOpacity;
    const baseR = SPEED_LINE_COLOR[0];
    const baseG = SPEED_LINE_COLOR[1];
    const baseB = SPEED_LINE_COLOR[2];
    const lengthScale = 0.7 + 0.3 * intensity;

    let any = false;
    for (let i = 0; i < this.max; i++) {
      if (!this.alive[i]) continue;
      any = true;
      const o = i * 6;
      const t = this.ageArr[i] / this.lifeArr[i];
      const frac = 1 - t;
      const fadeIn = Math.min(1, t / 0.18);
      const fade = fadeIn * frac * Math.sqrt(frac);
      const a = this.strengthArr[i] * fade * opacity;

      const rIn = this.radiusArr[i] + this.radialSpeedArr[i] * this.ageArr[i];
      const rOut = rIn + this.lengthArr[i] * lengthScale;
      const depth = this.depthArr[i];
      const hw = depth * invP0;
      const hh = depth * invP5;
      const ca = Math.cos(this.angleArr[i]);
      const sa = Math.sin(this.angleArr[i]);
      const z = -depth;

      this.posBuf[o] = ca * rIn * hw;
      this.posBuf[o + 1] = sa * rIn * hh;
      this.posBuf[o + 2] = z;
      this.posBuf[o + 3] = ca * rOut * hw;
      this.posBuf[o + 4] = sa * rOut * hh;
      this.posBuf[o + 5] = z;

      const cr = baseR * a;
      const cg = baseG * a;
      const cb = baseB * a;
      this.colBuf[o] = cr;
      this.colBuf[o + 1] = cg;
      this.colBuf[o + 2] = cb;
      this.colBuf[o + 3] = cr;
      this.colBuf[o + 4] = cg;
      this.colBuf[o + 5] = cb;
    }

    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.object.visible = any;
    if (!any) return;

    const parent = this.object.parent;
    if (parent !== null) {
      parent.updateWorldMatrix(true, false);
      this.tmpInverse.copy(parent.matrixWorld).invert();
      this.tmpLocal.multiplyMatrices(this.tmpInverse, camera.matrixWorld);
    } else {
      this.tmpLocal.copy(camera.matrixWorld);
    }
    this.object.matrix.copy(this.tmpLocal);
    this.object.matrixWorldNeedsUpdate = true;
  }

  setCapacity(cap: number): void {
    if (this.disposed) return;
    const next = Math.max(
      0,
      Math.min(this.max, Math.floor(Number.isFinite(cap) ? cap : this.max)),
    );
    this.capacityValue = next;
    if (next <= 0) {
      this.spawnAcc = 0;
      this.deactivateAll();
      return;
    }
    while (this.activeCountValue > next) {
      let victim = -1;
      for (let i = this.max - 1; i >= 0; i--) {
        if (this.alive[i]) {
          victim = i;
          break;
        }
      }
      if (victim < 0) break;
      this.killLine(victim);
    }
  }

  reset(): void {
    if (this.disposed) return;
    this.alive.fill(0);
    this.activeCountValue = 0;
    this.spawnAcc = 0;
    this.posBuf.fill(0);
    this.colBuf.fill(0);
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.object.visible = false;
    this.rngState = 0x51ed270b;
  }

  dispose(): void {
    if (this.disposed) return;
    this.alive.fill(0);
    this.activeCountValue = 0;
    this.spawnAcc = 0;
    this.object.visible = false;
    this.disposed = true;
    this.geometry.dispose();
    this.material.dispose();
    this.object.removeFromParent();
  }

  private spawnLine(intensity: number): boolean {
    if (this.activeCountValue >= this.capacityValue) return false;
    let slot = -1;
    for (let i = 0; i < this.max; i++) {
      if (!this.alive[i]) {
        slot = i;
        break;
      }
    }
    if (slot < 0) return false;

    this.alive[slot] = 1;
    this.activeCountValue++;
    this.ageArr[slot] = 0;
    this.lifeArr[slot] = 0.2 + this.rand() * 0.17;
    this.angleArr[slot] = this.rand() * Math.PI * 2;
    this.radiusArr[slot] = 0.64 + this.rand() * 0.24;
    this.radialSpeedArr[slot] = 1.5 + this.rand() * 1.2;
    this.depthArr[slot] = 2.2 + this.rand() * 0.9;
    this.lengthArr[slot] = 0.14 + this.rand() * 0.14;
    this.strengthArr[slot] = (0.7 + this.rand() * 0.3) * (0.45 + 0.55 * intensity);
    return true;
  }

  private killLine(i: number): void {
    if (!this.alive[i]) return;
    this.alive[i] = 0;
    this.activeCountValue = Math.max(0, this.activeCountValue - 1);
    const o = i * 6;
    for (let k = 0; k < 6; k++) {
      this.posBuf[o + k] = 0;
      this.colBuf[o + k] = 0;
    }
  }

  private deactivateAll(): void {
    this.alive.fill(0);
    this.activeCountValue = 0;
    this.posBuf.fill(0);
    this.colBuf.fill(0);
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.object.visible = false;
  }

  private rand(): number {
    let s = this.rngState;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.rngState = s | 0;
    return (s >>> 0) / 4294967296;
  }
}
