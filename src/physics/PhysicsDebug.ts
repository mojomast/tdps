/**
 * GRIPTAPE — debug visualization for the static physics world.
 *
 * Draws Rapier's collider wireframes as a single `THREE.LineSegments` object.
 * The line buffer is owned/cached by `RapierPhysics.getDebugLines()`, so this
 * view only re-uploads the GPU attribute when that buffer identity changes
 * (i.e. when colliders were added or the physics instance was rebuilt).
 */
import * as THREE from 'three';
import type { RapierPhysics } from './RapierPhysics';

const DEBUG_LINE_COLOR = 0x36f2c5;

export class PhysicsDebugView {
  private readonly scene: THREE.Scene;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.LineBasicMaterial;
  private readonly lines: THREE.LineSegments;
  private lastData: Float32Array | null = null;
  private disposed = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(0), 3),
    );
    this.material = new THREE.LineBasicMaterial({
      color: DEBUG_LINE_COLOR,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      toneMapped: false,
    });
    this.lines = new THREE.LineSegments(this.geometry, this.material);
    this.lines.name = 'physics-debug-lines';
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 1000;
    this.lines.visible = false;
    this.scene.add(this.lines);
  }

  /** Show or hide the debug wireframes and sync with the latest collider set. */
  update(physics: RapierPhysics, enabled: boolean): void {
    if (this.disposed) return;
    if (!enabled) {
      this.lines.visible = false;
      return;
    }

    const data = physics.getDebugLines();
    if (!data || data.length < 6) {
      this.lines.visible = false;
      this.lastData = null;
      return;
    }

    if (data !== this.lastData) {
      this.lastData = data;
      const existing = this.geometry.getAttribute('position');
      if (
        existing instanceof THREE.BufferAttribute &&
        existing.array instanceof Float32Array &&
        existing.array.length === data.length
      ) {
        existing.array.set(data);
        existing.needsUpdate = true;
      } else {
        this.geometry.setAttribute('position', new THREE.BufferAttribute(data, 3));
      }
    }
    this.lines.visible = true;
  }

  /** Remove the line object from the scene and release GPU resources. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.remove(this.lines);
    this.geometry.dispose();
    this.material.dispose();
    this.lastData = null;
  }
}
