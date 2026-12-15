import * as THREE from 'three';
import type { PhysicsQuery, SpawnPose, Vec3, WeaponDefinition } from '../contracts';
import { WEAPON_DEFINITIONS, weaponThumbnailSvg } from './catalog/weapons';

/** Draw without replacement, favouring families not already on the street. */
export class RunDeck {
  private pool: WeaponDefinition[] = [];
  constructor(private readonly random = Math.random) {}

  draw(active: string, displayed: WeaponDefinition[]): WeaponDefinition {
    const allowed = (w: WeaponDefinition) => w.id !== active && !displayed.some(d => d.id === w.id);
    if (!this.pool.some(allowed)) this.pool = [...WEAPON_DEFINITIONS];
    const choices = this.pool.filter(allowed);
    const unique = choices.filter(w => !displayed.some(d => d.family === w.family));
    const options = unique.length ? unique : choices;
    const weapon = options[Math.floor(this.random() * options.length)];
    this.pool.splice(this.pool.indexOf(weapon), 1);
    return weapon;
  }
}

const accents = ['#52ffed', '#ffca36', '#ff78b4', '#aaff71', '#99bdff'];

/** Reuse the garage art as lightweight, double-sided collectible skate passes. */
function makePass(position: Vec3, index: number) {
  const accent = accents[index % accents.length];
  const root = new THREE.Group();
  root.position.copy(position);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.82, 0.91, 36),
    new THREE.MeshBasicMaterial({ color: accent, side: THREE.DoubleSide, toneMapped: false }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.08;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 320;
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, toneMapped: false, depthWrite: false }));
  sign.scale.set(1.86, 1.16, 1);
  sign.position.y = 1.06;
  root.add(ring, sign);
  let art: HTMLImageElement | undefined;
  return {
    root, sign, ring,
    show(weapon: WeaponDefinition) {
      root.visible = true;
      root.name = `run-drop:${weapon.id}`;
      ctx.clearRect(0, 0, 512, 320);
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, 512, 272);
      ctx.beginPath(); ctx.moveTo(204, 270); ctx.lineTo(256, 319); ctx.lineTo(308, 270); ctx.fill();
      ctx.fillStyle = '#191621';
      ctx.fillRect(7, 7, 498, 202);
      ctx.textAlign = 'center';
      ctx.font = 'italic 900 43px system-ui';
      ctx.fillText(weapon.name.toUpperCase(), 256, 256, 484);
      ctx.fillStyle = accent;
      ctx.font = '900 28px system-ui';
      ctx.fillText(`+  ${weapon.family.toUpperCase()}  +`, 256, 40);
      texture.needsUpdate = true;
      const img = new Image();
      art = img;
      img.onload = () => {
        if (art !== img) return;
        ctx.drawImage(img, 70, 42, 372, 166);
        texture.needsUpdate = true;
      };
      img.src = 'data:image/svg+xml,' + encodeURIComponent(weaponThumbnailSvg(weapon.id));
    },
    dispose() {
      art = undefined;
      root.removeFromParent();
      texture.dispose(); sign.material.dispose(); ring.geometry.dispose(); ring.material.dispose();
    },
  };
}

type Slot = { pass: ReturnType<typeof makePass>; weapon: WeaponDefinition; cooldown: number };

export class RunDrops {
  private readonly slots: Slot[] = [];
  private readonly forward = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();
  private deck = new RunDeck();
  private downhill = false;

  constructor(private readonly scene: THREE.Scene) {}

  start(spawn: SpawnPose, world: PhysicsQuery, active: string, gates?: readonly { position: Vec3 }[]) {
    this.clear();
    this.deck = new RunDeck();
    this.downhill = !!gates;
    if (gates) {
      for (let i = 1; i < gates.length; i += 7) {
        const p = gates[i].position;
        this.add({ ...p, y: p.y - 2 }, active);
      }
      return;
    }
    // Offset the first two choices from the starting sightline. Sample the
    // skate surface so a stand is never placed inside a wall or above a ramp.
    const p = spawn.position;
    for (const [side, forward] of [[-3.2, 5.2], [3.2, 5.2], [0, 12]]) {
      for (const turn of [0, 0.38, -0.38, 0.85, -0.85, 1.4, -1.4, Math.PI]) {
        const yaw = spawn.yaw + (side > 0 ? -turn : turn);
        const x = p.x + side * Math.cos(yaw) - forward * Math.sin(yaw);
        const z = p.z - side * Math.sin(yaw) - forward * Math.cos(yaw);
        const ground = world.raycast({ x, y: p.y + 2, z }, { x: 0, y: -1, z: 0 }, 6);
        if (!ground || ground.normal.y < 0.76 || world.overlapSphere({ x, y: ground.point.y + 0.85, z }, 0.58)) continue;
        if (this.slots.some(s => s.pass.root.position.distanceTo(ground.point) < 3.5)) continue;
        this.add(ground.point, active);
        break;
      }
    }
  }

  private add(position: Vec3, active: string) {
    const pass = makePass(position, this.slots.length);
    const weapon = this.deck.draw(active, this.slots.map(s => s.weapon));
    pass.show(weapon);
    this.scene.add(pass.root);
    this.slots.push({ pass, weapon, cooldown: 0 });
  }

  step(dt: number, player: Vec3, active: string): WeaponDefinition | undefined {
    for (const slot of this.slots) {
      const { pass } = slot;
      const p = pass.root.position;
      const distance = Math.hypot(player.x - p.x, player.z - p.z);
      if (!pass.root.visible) {
        slot.cooldown -= dt;
        if (slot.cooldown <= 0 && distance > 3) {
          slot.weapon = this.deck.draw(active, this.slots.map(s => s.weapon));
          pass.show(slot.weapon);
        }
      } else if (distance < (this.downhill ? 2.6 : 1.5) && Math.abs(player.y - p.y) < 2.1) {
        pass.root.visible = false;
        slot.cooldown = this.downhill ? Infinity : 15;
        return slot.weapon;
      }
    }
  }

  animate(time: number, camera: THREE.Camera) {
    camera.getWorldDirection(this.forward);
    for (const [i, { pass }] of this.slots.entries()) {
      if (!pass.root.visible) continue;
      const wave = Math.sin(time * 3 + i);
      pass.sign.position.y = 1.05 + 0.11 * wave;
      pass.ring.scale.setScalar(1 + wave * 0.08);
      // Fade the card across the reticle; keep the ground ring visible for collection.
      this.offset.copy(pass.root.position).add(pass.sign.position).sub(camera.position);
      const depth = this.offset.dot(this.forward);
      const clearance = this.offset.addScaledVector(this.forward, -depth).length();
      pass.sign.material.opacity = 0.18 + 0.82 * THREE.MathUtils.smoothstep(clearance, 0.65, 1.3);
    }
  }

  clear() {
    for (const slot of this.slots) slot.pass.dispose();
    this.slots.length = 0;
  }
}
