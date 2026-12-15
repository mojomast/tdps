import * as THREE from 'three';
import type { PlayerState } from '../contracts';
import { h, setText } from '../ui/dom';
import { BLAST_ANGLE, BLAST_RANGE, FLAME_RADIUS, PULSE_RADIUS, RECHARGE, RUN_SECONDS, type Pursuit } from './Pursuit';
import { makeRunner, wardrobeSize } from './Wardrobe';
import './hunted.css';
import { CarryView } from './CarryView';
import { GoreBurst } from '../effects/GoreBurst';

function item(label: string, symbol: string) {
  const key = h('kbd'), stock = h('b');
  const row = h('div', { class: 'hunt-item' }, key, h('span', { html: symbol }), label, stock);
  return { row, update(binding: string, count: number, busy: boolean) {
    setText(key, binding);
    setText(stock, `×${count}`);
    row.classList.toggle('unavailable', !count || busy);
  } };
}

export class HuntView {
  readonly carry: CarryView;
  private readonly reticle = h('div', { class: 'hunt-reticle' });
  private readonly group = new THREE.Group();
  private readonly gore = new GoreBurst(this.group);
  private lastTime = 0;
  private readonly runners: ReturnType<typeof makeRunner>[];
  private readonly looks: number[];
  private readonly reserves: ReturnType<typeof makeRunner>[];
  private readonly shotgun = item('Double-barrel shotgun', '<svg viewBox="0 0 50 24"><path fill="#ffc646" d="M1 13 15 9h12v7h-9l-13 7Z"/><path fill="#ffefcc" d="m16 8 32-6v4l-32 6zm10 4 22-5v3l-22 5Z"/></svg>');
  private readonly molotov = item('Molotov cocktail', '<svg viewBox="0 0 50 24"><path fill="#66e0be" d="m12 17 8-8 5 1 5-5 3 3-5 5 1 4-7 7Z"/><path fill="#ff842f" d="M33 6q-3-4 4-6l-1 4 6-3q0 8-9 5"/></svg>');
  private readonly blast = new THREE.Mesh(new THREE.RingGeometry(0.78, 1, 32, 1, Math.PI / 2 - BLAST_ANGLE, 2 * BLAST_ANGLE), new THREE.MeshBasicMaterial({ color: 0xffd342, transparent: true, side: THREE.DoubleSide }));
  private readonly fire = new THREE.Group();
  private readonly sparks = new THREE.InstancedMesh(new THREE.ConeGeometry(0.24, 1, 5), new THREE.MeshBasicMaterial(), 64);
  private readonly sparkPose = new THREE.Object3D();
  private readonly ring = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 64), new THREE.MeshBasicMaterial({ color: 0x42ffea, side: THREE.DoubleSide, transparent: true }));
  private readonly clock = h('strong');
  private readonly health = h('span');
  private readonly defense = h('b');
  private readonly fill = h('i');
  private readonly alert = h('strong', { class: 'hunt-alert' });
  private readonly dots: HTMLElement[];
  private readonly hud: HTMLElement;
  private readonly intro = h('div', { class: 'hunt-intro' },
    h('strong', { text: 'HUNTED' }),
    h('p', { text: 'Evade plainclothes CIA agents for 60 seconds. Three grabs and Terry is caught.' }),
    h('p', { text: 'Aim with the camera. Hold right click for a throw preview, release to toss. Land flips and grabs to restock.' }),
    h('b', { text: 'Push off to start  ·  W / Left stick' }));

  constructor(private readonly run: Pursuit, scene: THREE.Scene, ui: HTMLElement) {
    this.carry = new CarryView(run);
    run.onRepel = agent => this.gore.burst(agent, 1, true);
    this.group.add(this.carry.group);
    const start = Math.floor(Math.random() * wardrobeSize);
    const cast = Array.from({ length: wardrobeSize }, (_, i) => makeRunner(i + start));
    this.runners = cast.slice(0, run.agents.length);
    this.reserves = cast.slice(run.agents.length);
    this.looks = run.agents.map(a => a.appearance);
    for (const { root } of cast) {
      root.visible = false;
      this.group.add(root);
    }
    this.dots = run.agents.map(() => h('i'));
    this.ring.rotation.x = -Math.PI / 2;
    const glow = new THREE.Mesh(new THREE.CircleGeometry(FLAME_RADIUS, 48), new THREE.MeshBasicMaterial({ color: 0xff5424, transparent: true, opacity: 0.42 }));
    glow.rotation.x = -Math.PI / 2;
    for (let i = 0; i < this.sparks.count; i++) this.sparks.setColorAt(i, new THREE.Color([0xff4611, 0xffac26, 0xffec74][i % 3]));
    this.sparks.frustumCulled = false;
    this.fire.add(glow, this.sparks);
    this.group.add(this.ring, this.blast, this.fire);
    scene.add(this.group);
    this.hud = h('div', { class: 'hunt-hud', testid: 'hunt-hud' },
      h('div', { class: 'hunt-clock' }, 'CIA PURSUIT', this.clock, this.health), this.alert,
      h('div', { class: 'hunt-scope' }, h('div', { class: 'hunt-radar' }, ...this.dots),
        h('div', { class: 'hunt-meter' }, this.defense, h('div', {}, this.fill))),
      h('div', { class: 'hunt-items' }, this.shotgun.row, this.molotov.row), this.reticle, this.intro);
    ui.querySelector('.gt-hud-layer')!.append(this.hud);
    ui.classList.add('is-hunted');
  }

  update(player: PlayerState, camera: THREE.Camera, gamepad: boolean) {
    const run = this.run;
    this.gore.update(Math.min(0.08, run.time - this.lastTime));
    this.lastTime = run.time;
    const forward = camera.getWorldDirection(new THREE.Vector3());
    const yaw = Math.atan2(-forward.x, -forward.z);
    let warning = false;
    for (const a of run.agents) {
      if (this.looks[a.index] !== a.appearance) {
        const previous = this.runners[a.index];
        previous.root.visible = false;
        this.reserves.push(previous);
        this.runners[a.index] = this.reserves.shift()!;
        this.looks[a.index] = a.appearance;
      }
      const { root, torso, marker, limbs } = this.runners[a.index];
      const dot = this.dots[a.index];
      root.visible = a.active;
      dot.hidden = !a.active;
      if (!a.active) continue;
      const dx = a.x - player.position.x, dz = a.z - player.position.z;
      const distance = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, -dz) + yaw;
      const radius = Math.min(distance * 2.5, 46);
      dot.style.transform = `translate(${radius * Math.sin(angle)}px,${-radius * Math.cos(angle)}px)`;
      dot.style.background = a.stunned ? '#82ffeb' : distance <= PULSE_RADIUS ? '#ff4c2d' : '#ffbf56';
      root.position.set(a.x, a.y, a.z);
      root.rotation.y = a.yaw;
      const lean = Math.min(1, a.stunned * 2);
      const stride = !run.started || a.stunned || distance < 1.08 ? 0 : Math.sin(a.stride);
      torso.position.y = 0.9 - 0.32 * lean - 0.045 * Math.abs(stride);
      torso.rotation.x = -lean + (run.started ? 0.13 : 0);
      marker.material.color.set(a.stunned ? 0x33feda : a.reach ? 0xffffff : 0xff3f1e);
      marker.scale.setScalar(a.reach ? 1.6 : 1);
      marker.position.y = 2.28 - lean * 0.65;
      for (const { leg, shin, arm, sign } of limbs) {
        const swing = stride * sign;
        leg.rotation.x = swing * 0.65 - 0.18 - lean * 0.55;
        shin.rotation.x = Math.max(0, swing) * 0.78 + lean;
        arm.rotation.x = a.reach ? -1.05 : -swing * 0.95 - lean * 0.8;
      }
      if (a.reach) warning = true;
    }
    this.ring.visible = !!run.pulse && run.pulseAge < 0.45;
    if (run.pulse && this.ring.visible) {
      this.ring.position.copy(run.pulse);
      this.ring.position.y += 0.32;
      this.ring.scale.setScalar(PULSE_RADIUS * Math.sqrt(run.pulseAge / 0.45));
      this.ring.material.opacity = 1 - run.pulseAge / 0.45;
    }
    this.carry.update();
    this.reticle.hidden = !!run.flight || player.mode === 'bail';
    this.reticle.classList.toggle('aiming', run.aiming);
    this.shotgun.update(gamepad ? 'L3' : 'LMB / T', run.shots, !!run.blast || !!run.flight || run.aiming);
    this.molotov.update(gamepad ? 'Back' : 'RMB / V', run.cocktails, !!run.flames || !!run.flight);
    this.blast.visible = !!run.blast;
    if (run.blast) {
      const { origin, yaw, age } = run.blast;
      this.blast.position.copy(origin).y += 0.8;
      this.blast.rotation.set(-Math.PI / 2, yaw, 0, 'YXZ');
      this.blast.scale.setScalar(BLAST_RANGE * Math.sqrt(age / 0.32));
      this.blast.material.opacity = 1 - age / 0.32;
    }
    this.fire.visible = !!run.flames;
    if (run.flames) {
      const { center, age } = run.flames;
      this.fire.position.copy(center).y += 0.075;
      this.fire.scale.y = Math.min(1, (4 - age) * 3);
      const pose = this.sparkPose;
      for (let i = 0; i < this.sparks.count; i++) {
        const angle = 2.4 * i, radius = Math.sqrt((i + 1) / this.sparks.count) * FLAME_RADIUS;
        const wave = Math.sin(age * 14 + i * 7.5);
        pose.scale.y = 0.62 + 0.34 * wave;
        pose.rotation.z = wave * 0.25;
        pose.position.set(radius * Math.sin(angle), pose.scale.y * 0.5, radius * Math.cos(angle));
        pose.updateMatrix();
        this.sparks.setMatrixAt(i, pose.matrix);
      }
      this.sparks.instanceMatrix.needsUpdate = true;
    }
    this.intro.hidden = run.started || run.aiming;
    setText(this.clock, `${Math.ceil(RUN_SECONDS - run.time)}s`);
    setText(this.health, '◆'.repeat(run.lives) + '◇'.repeat(3 - run.lives));
    setText(this.alert, run.grace > 1.25 ? 'GRABBED  −1' : warning ? (run.cooldown ? 'JUMP!' : 'PULSE NOW!') : '');
    this.hud.classList.toggle('danger', warning || run.grace > 1.9);
    setText(this.defense, `${gamepad ? 'R3' : 'R'}  /  PULSE  ${run.cooldown ? Math.ceil(run.cooldown) + 's' : 'READY'}`);
    this.fill.style.transform = `scaleX(${1 - run.cooldown / RECHARGE})`;
  }

  dispose() {
    this.run.onRepel = undefined;
    this.gore.dispose();
    this.carry.dispose();
    this.group.removeFromParent();
    this.sparks.dispose();
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.group.traverse(o => {
      if (o instanceof THREE.Mesh) {
        geometries.add(o.geometry);
        materials.add(o.material);
      }
    });
    geometries.forEach(g => g.dispose());
    materials.forEach(m => m.dispose());
    this.hud.closest('#ui-root')?.classList.remove('is-hunted');
    this.hud.remove();
  }
}
