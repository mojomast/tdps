import * as THREE from 'three';
import type { ChallengeWorldMarker } from './ChallengeSystem';

/**
 * In-world challenge beacons.
 *
 * Pools a small set of meshes/materials; `update` never creates objects.
 * Canvas textures (checkpoint numbers) are only made when `document` exists so
 * the class can be imported and unit-tested in Node.
 */

interface SlotMaterials {
  beam: THREE.MeshBasicMaterial;
  gate: THREE.MeshBasicMaterial;
  ground: THREE.MeshBasicMaterial;
  inner: THREE.MeshBasicMaterial;
  core: THREE.MeshBasicMaterial;
  ringA: THREE.MeshBasicMaterial;
  ringB: THREE.MeshBasicMaterial;
  cone: THREE.MeshBasicMaterial;
  label: THREE.SpriteMaterial;
}

interface MarkerSlot {
  root: THREE.Group;
  beam: THREE.Mesh;
  gate: THREE.Mesh;
  ground: THREE.Mesh;
  inner: THREE.Mesh;
  core: THREE.Mesh;
  ringA: THREE.Mesh;
  ringB: THREE.Mesh;
  cone: THREE.Mesh;
  label: THREE.Sprite;
  materials: SlotMaterials;
  lastKind: string | null;
  lastOrder: number;
  lastLabelOrder: number;
  lastActive: boolean;
  lastCollected: boolean;
}

const CHECKPOINT_COLORS = [
  0xffd166, // marigold
  0x3fd0c9, // teal
  0xff6a4d, // coral
  0xb9d44a, // acid lime
  0xe3437a, // hot pink
] as const;

const START_COLOR = 0xffd166;
const COLLECTIBLE_COLOR = 0xffc247;
const ZONE_COLOR = 0x35b5aa;
const COLLECTED_COLOR = 0x4b6d70;

const POOL_SIZE = 12;

function meshGlow(
  color: number,
  opacity: number,
  additive = true,
): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export class ChallengeMarkerRenderer {
  readonly group: THREE.Group;

  private readonly scene: THREE.Scene;
  private readonly slots: MarkerSlot[] = [];
  private readonly numberTextures = new Map<number, THREE.CanvasTexture>();
  private readonly groundGeometry: THREE.RingGeometry;
  private readonly gateGeometry: THREE.TorusGeometry;
  private readonly beamGeometry: THREE.CylinderGeometry;
  private readonly coreGeometry: THREE.OctahedronGeometry;
  private readonly tapeGeometry: THREE.TorusGeometry;
  private readonly coneGeometry: THREE.ConeGeometry;
  private disposed = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'challenge-markers';

    this.groundGeometry = new THREE.RingGeometry(0.7, 1, 48);
    this.groundGeometry.rotateX(-Math.PI / 2);
    this.gateGeometry = new THREE.TorusGeometry(1, 0.045, 8, 48);
    this.beamGeometry = new THREE.CylinderGeometry(0.16, 0.34, 1, 12, 1, true);
    this.coreGeometry = new THREE.OctahedronGeometry(0.36, 0);
    this.tapeGeometry = new THREE.TorusGeometry(0.4, 0.11, 8, 28);
    this.coneGeometry = new THREE.ConeGeometry(0.5, 0.85, 4);

    for (let i = 0; i < POOL_SIZE; i += 1) {
      this.slots.push(this.createSlot());
    }

    scene.add(this.group);
  }

  update(
    dt: number,
    markers: readonly ChallengeWorldMarker[],
    elapsed: number,
  ): void {
    if (this.disposed) return;
    const count = Math.min(markers.length, this.slots.length);
    for (let index = 0; index < this.slots.length; index += 1) {
      const slot = this.slots[index];
      if (index >= count) {
        slot.root.visible = false;
        continue;
      }
      this.updateSlot(slot, index, markers[index], elapsed, dt);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.remove(this.group);
    for (const slot of this.slots) {
      this.group.remove(slot.root);
      slot.materials.beam.dispose();
      slot.materials.gate.dispose();
      slot.materials.ground.dispose();
      slot.materials.inner.dispose();
      slot.materials.core.dispose();
      slot.materials.ringA.dispose();
      slot.materials.ringB.dispose();
      slot.materials.cone.dispose();
      slot.materials.label.dispose();
    }
    this.slots.length = 0;
    for (const texture of this.numberTextures.values()) texture.dispose();
    this.numberTextures.clear();
    this.groundGeometry.dispose();
    this.gateGeometry.dispose();
    this.beamGeometry.dispose();
    this.coreGeometry.dispose();
    this.tapeGeometry.dispose();
    this.coneGeometry.dispose();
  }

  // -------------------------------------------------------------------------
  // Setup
  // -------------------------------------------------------------------------

  private createSlot(): MarkerSlot {
    const materials: SlotMaterials = {
      beam: meshGlow(START_COLOR, 0.3),
      gate: meshGlow(START_COLOR, 0.85),
      ground: meshGlow(START_COLOR, 0.55),
      inner: meshGlow(START_COLOR, 0.35),
      core: meshGlow(COLLECTIBLE_COLOR, 1, false),
      ringA: meshGlow(COLLECTIBLE_COLOR, 0.9),
      ringB: meshGlow(COLLECTIBLE_COLOR, 0.7),
      cone: meshGlow(START_COLOR, 0.95),
      label: new THREE.SpriteMaterial({
        transparent: true,
        opacity: 1,
        depthWrite: false,
        depthTest: true,
        toneMapped: false,
      }),
    };

    const root = new THREE.Group();
    root.visible = false;

    const beam = new THREE.Mesh(this.beamGeometry, materials.beam);
    beam.renderOrder = 6;
    const gate = new THREE.Mesh(this.gateGeometry, materials.gate);
    gate.renderOrder = 7;
    const ground = new THREE.Mesh(this.groundGeometry, materials.ground);
    ground.renderOrder = 5;
    const inner = new THREE.Mesh(this.groundGeometry, materials.inner);
    inner.renderOrder = 5;
    const core = new THREE.Mesh(this.coreGeometry, materials.core);
    core.renderOrder = 8;
    const ringA = new THREE.Mesh(this.tapeGeometry, materials.ringA);
    ringA.renderOrder = 8;
    const ringB = new THREE.Mesh(this.tapeGeometry, materials.ringB);
    ringB.renderOrder = 8;
    const cone = new THREE.Mesh(this.coneGeometry, materials.cone);
    cone.renderOrder = 7;
    const label = new THREE.Sprite(materials.label);
    label.scale.set(1.25, 1.25, 1.25);
    label.renderOrder = 9;

    root.add(beam, gate, ground, inner, core, ringA, ringB, cone, label);
    this.group.add(root);

    return {
      root,
      beam,
      gate,
      ground,
      inner,
      core,
      ringA,
      ringB,
      cone,
      label,
      materials,
      lastKind: null,
      lastOrder: -1,
      lastLabelOrder: -1,
      lastActive: false,
      lastCollected: false,
    };
  }

  // -------------------------------------------------------------------------
  // Per-frame pool update
  // -------------------------------------------------------------------------

  private updateSlot(
    slot: MarkerSlot,
    index: number,
    marker: ChallengeWorldMarker,
    elapsed: number,
    dt: number,
  ): void {
    const kind = marker.kind;
    const order = marker.order ?? 0;
    const collected = marker.collected === true;
    const active = marker.active;

    slot.root.visible = true;
    slot.root.position.set(marker.position.x, marker.position.y, marker.position.z);

    const isCollectible = kind === 'collectible';
    const isZone = kind === 'zone';
    const isCheckpoint = kind === 'checkpoint';
    const isStart = kind === 'start';

    const styleChanged =
      slot.lastKind !== kind ||
      slot.lastOrder !== order ||
      slot.lastActive !== active ||
      slot.lastCollected !== collected;
    if (styleChanged) {
      this.applyStyle(slot, kind, order, active, collected);
      slot.lastKind = kind;
      slot.lastOrder = order;
      slot.lastActive = active;
      slot.lastCollected = collected;
    }

    slot.beam.visible = isCheckpoint || isStart;
    slot.gate.visible = isCheckpoint || isStart;
    slot.ground.visible = true;
    slot.inner.visible = isZone;
    slot.core.visible = isCollectible;
    slot.ringA.visible = isCollectible;
    slot.ringB.visible = isCollectible;
    slot.cone.visible = isStart;

    const bob = Math.sin(elapsed * 2.15 + index * 0.71) * 0.09;
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 2.2 + index * 1.13);

    if (isCollectible) {
      const hover = 1.0 + bob;
      slot.core.position.set(0, hover, 0);
      slot.core.rotation.set(elapsed * 0.55 + index, elapsed * 1.8, 0);
      slot.ringA.position.set(0, hover + 0.23, 0);
      slot.ringA.rotation.set(Math.PI / 2, elapsed * 0.9 + index, 0);
      slot.ringB.position.set(0, hover - 0.23, 0);
      slot.ringB.rotation.set(Math.PI / 2, -elapsed * 0.7 + index, 0);
      const ringScale = 0.84 + pulse * 0.08;
      slot.ringA.scale.setScalar(ringScale);
      slot.ringB.scale.setScalar(1.08 - pulse * 0.06);
      slot.ground.position.set(0, 0.03, 0);
      slot.ground.scale.setScalar(0.82 + pulse * 0.06);
      slot.label.visible = false;
      return;
    }

    if (isZone) {
      const radius = clamp(marker.radius, 0.8, 6);
      const groundLocal = Math.min(0.03, -marker.position.y + 0.03);
      slot.ground.position.set(0, groundLocal, 0);
      slot.ground.scale.setScalar(radius * (1 + pulse * 0.045));
      slot.inner.position.set(0, groundLocal + 0.015, 0);
      slot.inner.scale.setScalar(radius * (0.55 + pulse * 0.05));
      this.positionNumberLabel(
        slot,
        order,
        groundLocal + 2.0 + radius * 0.2,
        0.85,
      );
      return;
    }

    // Checkpoint gate and start chevron share a pillar-of-light treatment.
    const groundLocal = -marker.position.y + 0.03;
    const gateScale = isStart
      ? clamp(marker.radius * 0.52, 1.0, 1.5)
      : clamp(marker.radius * 0.55, 1.0, 2.2);
    slot.gate.position.set(0, groundLocal + gateScale, 0);
    slot.gate.scale.setScalar(gateScale);
    slot.gate.rotation.set(0, Math.sin(elapsed * 0.35 + index * 1.3) * 0.45, 0);

    slot.beam.position.set(0, groundLocal + 3.4, 0);
    slot.beam.scale.set(1 + pulse * 0.18, 6.8, 1 + pulse * 0.18);

    slot.ground.position.set(0, groundLocal, 0);
    slot.ground.scale.setScalar(isStart ? 1.4 : 1.55 + pulse * 0.08);

    if (isStart) {
      slot.cone.position.set(0, groundLocal + gateScale * 2 + 0.75 + bob, 0);
      slot.cone.rotation.set(0, elapsed * 1.4, 0);
    }

    const labelY = groundLocal + gateScale * 2 + 0.75;
    this.positionNumberLabel(slot, order, labelY, 1.0);
  }

  private positionNumberLabel(
    slot: MarkerSlot,
    order: number,
    localY: number,
    scale: number,
  ): void {
    const show = order > 0 && typeof document !== 'undefined';
    slot.label.visible = show;
    if (!show) return;
    if (slot.lastLabelOrder !== order) {
      const texture = this.getNumberTexture(order);
      if (texture) {
        slot.materials.label.map = texture;
        slot.materials.label.needsUpdate = true;
      } else {
        slot.label.visible = false;
      }
      slot.lastLabelOrder = order;
    }
    slot.label.position.set(0, localY, 0);
    slot.label.scale.setScalar(scale);
  }

  private applyStyle(
    slot: MarkerSlot,
    kind: ChallengeWorldMarker['kind'],
    order: number,
    active: boolean,
    collected: boolean,
  ): void {
    let color: number;
    if (collected) color = COLLECTED_COLOR;
    else if (kind === 'start') color = START_COLOR;
    else if (kind === 'collectible') color = COLLECTIBLE_COLOR;
    else if (kind === 'zone') color = ZONE_COLOR;
    else if (order > 0) {
      color = CHECKPOINT_COLORS[(order - 1) % CHECKPOINT_COLORS.length];
    } else color = CHECKPOINT_COLORS[1];

    const dim = collected ? 0.18 : active ? 1 : 0.4;
    slot.materials.beam.color.setHex(color);
    slot.materials.gate.color.setHex(color);
    slot.materials.ground.color.setHex(color);
    slot.materials.inner.color.setHex(color);
    slot.materials.core.color.setHex(collected ? COLLECTED_COLOR : 0xfff2cf);
    slot.materials.ringA.color.setHex(color);
    slot.materials.ringB.color.setHex(color);
    slot.materials.cone.color.setHex(color);
    slot.materials.label.color.setHex(0xfff4dd);

    slot.materials.beam.opacity = 0.3 * dim;
    slot.materials.gate.opacity = 0.85 * dim;
    slot.materials.ground.opacity = 0.55 * dim;
    slot.materials.inner.opacity = 0.4 * dim;
    slot.materials.core.opacity = Math.min(1, 1.4 * dim);
    slot.materials.ringA.opacity = 0.9 * dim;
    slot.materials.ringB.opacity = 0.7 * dim;
    slot.materials.cone.opacity = 0.95 * dim;
    slot.materials.label.opacity = Math.min(1, dim + 0.15);
  }

  private getNumberTexture(order: number): THREE.CanvasTexture | null {
    const cached = this.numberTextures.get(order);
    if (cached) return cached;
    if (typeof document === 'undefined') return null;

    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      return null;
    }
    if (!ctx) return null;

    ctx.clearRect(0, 0, 128, 128);
    ctx.beginPath();
    ctx.arc(64, 64, 57, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(22, 20, 19, 0.72)';
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#ffd166';
    ctx.stroke();

    ctx.font = '900 82px Impact, "Arial Narrow", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#1a1615';
    ctx.fillStyle = '#fff5df';
    ctx.strokeText(String(order), 64, 68);
    ctx.fillText(String(order), 64, 68);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    this.numberTextures.set(order, texture);
    return texture;
  }
}
