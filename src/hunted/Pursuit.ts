import type { PhysicsQuery, PlayerState, Vec3 } from '../contracts';
import { throwArc, type Aim, type ThrowArc } from './ThrowArc';

export const RUN_SECONDS = 60;
const MAX_SHOTS = 12;
const MAX_COCKTAILS = 6;
export const PULSE_RADIUS = 8;
export const RECHARGE = 8;
export const FLAME_RADIUS = 3.6;
export const BLAST_RANGE = 13;
export const BLAST_ANGLE = Math.PI * 0.31;
export type HuntMove = 'pulse' | 'shotgun' | 'molotov';
export type Reaction = { zone: 'high' | 'center' | 'side' | 'low'; side: number; start: number };
const DOWN = { x: 0, y: -1, z: 0 };
const OPENING = [-0.36, 0.35, 2.5, -1.2, 0.18, -0.6];
type Rider = Pick<PlayerState, 'position' | 'velocity' | 'yaw' | 'mode'>;
export type Agent = Vec3 & {
  index: number;
  active: boolean;
  yaw: number;
  stride: number;
  reach: number;
  stunned: number;
  reaction: Reaction | null;
  blocked: number;
  retry: number;
  appearance: number;
};

/** One run. Agent navigation is sampled at 30 Hz; input and contact use the skate clock. */
export class Pursuit {
  readonly agents: Agent[] = OPENING.map((_, index) => ({
    index, active: false, yaw: 0, stride: 0, reach: 0, stunned: 0, reaction: null, blocked: 0, retry: 0, appearance: index, x: 0, y: 0, z: 0,
  }));
  time = 0;
  lives = 3;
  repelled = 0;
  onRepel?: (agent: Agent, reaction: Reaction) => void;
  cooldown = 0;
  grace = 0;
  started = false;
  pulse: Vec3 | null = null;
  pulseAge = 0;
  shots = MAX_SHOTS;
  cocktails = MAX_COCKTAILS;
  aiming = false;
  preview: ThrowArc | null = null;
  flight: { arc: ThrowArc; age: number } | null = null;
  blast: { origin: Vec3; yaw: number; age: number } | null = null;
  flames: { center: Vec3; age: number } | null = null;
  private nextLook = OPENING.length;
  private accumulator = 0;
  private spawnCount = 0;

  constructor(private readonly world: PhysicsQuery, player: Rider) {
    for (const a of this.agents.slice(0, 3)) this.place(a, player, OPENING[a.index]);
  }

  get result() {
    if (!this.lives) return 'caught';
    return this.time >= RUN_SECONDS ? 'escaped' : null;
  }

  recharge(seconds: number) {
    this.cooldown = Math.max(0, this.cooldown - seconds);
  }

  rewardTrick() {
    this.recharge(2);
    if (this.shots < MAX_SHOTS) this.shots++;
    else if (this.cocktails < MAX_COCKTAILS) this.cocktails++;
  }

  setAim(rider: Rider, aim: Aim, held: boolean) {
    this.aiming = held && !this.flames && !this.flight && this.cocktails > 0 && rider.mode !== 'bail';
    this.preview = this.aiming ? throwArc(this.world, rider.position, aim) : null;
  }

  step(dt: number, rider: Rider, move?: HuntMove, aim: Aim = { yaw: rider.yaw, pitch: -0.2 }) {
    if (this.result || !this.started) return;
    this.time = Math.min(RUN_SECONDS, this.time + dt);
    this.recharge(dt);
    this.grace = Math.max(0, this.grace - dt);
    this.pulseAge += dt;
    if (this.blast && (this.blast.age += dt) >= 0.32) this.blast = null;
    if (this.flames && (this.flames.age += dt) >= 4) this.flames = null;
    if (this.flight) {
      this.flight.age += dt;
      if (this.flight.age >= this.flight.arc.duration) {
        const { points } = this.flight.arc;
        this.flames = { center: points[points.length - 1], age: 0 };
        this.flight = null;
      }
    }
    if (this.time >= RUN_SECONDS) return;
    if (rider.mode === 'bail') move = undefined;
    if (move === 'pulse' && !this.cooldown) {
      this.cooldown = RECHARGE;
      this.pulse = { ...rider.position };
      this.pulseAge = 0;
      this.scatter(rider.position, PULSE_RADIUS, 'pulse');
    } else if (move === 'shotgun' && this.shots && !this.blast && !this.aiming && !this.flight) {
      this.shots--;
      this.blast = { origin: { ...rider.position }, yaw: aim.yaw, age: 0 };
      this.scatter(rider.position, BLAST_RANGE, aim);
    } else if (move === 'molotov' && this.cocktails && !this.flames && !this.flight) {
      const arc = this.preview ?? throwArc(this.world, rider.position, aim);
      this.aiming = false;
      this.preview = null;
      if (arc) {
        this.cocktails--;
        this.flight = { arc, age: 0 };
      }
    }

    this.accumulator += dt;
    const moveDt = this.accumulator >= 1 / 30 ? this.accumulator : 0;
    if (moveDt) this.accumulator = 0;
    if (this.flames && (moveDt || this.flames.age === 0)) {
      this.scatter(this.flames.center, FLAME_RADIUS, 'flames');
    }
    for (const a of this.agents) {
      if (!a.active) {
        a.retry -= dt;
        if (a.retry <= 0 && this.time >= (a.index - 2) * 15) this.place(a, rider);
        continue;
      }
      if (moveDt) this.chase(a, rider, moveDt);
      a.stunned = Math.max(0, a.stunned - dt);
      if (!a.stunned) a.reaction = null;
      const p = rider.position;
      const near = Math.hypot(a.x - p.x, a.z - p.z) < 2.15 && Math.abs(a.y - p.y) < 0.85;
      if (!near || !a.active || a.stunned || this.grace || !this.clear(a, p)) {
        a.reach = 0;
        continue;
      }
      // Breaking contact (including an ollie over the grab) cancels the wind-up.
      a.reach += dt / (0.58 - this.time * 0.003);
      if (a.reach >= 1) {
        this.lives--;
        this.grace = 2.4;
        this.scatter(p, 4, 'grab');
      }
    }
  }

  private clear(a: Vec3, p: Vec3) {
    const x = p.x - a.x, z = p.z - a.z, d = Math.hypot(x, z);
    return d < 0.1 || !this.world.raycast({ x: a.x, y: a.y + 0.95, z: a.z }, { x: x / d, y: 0, z: z / d }, d);
  }

  private scatter(p: Vec3, radius: number, source: 'pulse' | 'flames' | 'grab' | Aim) {
    const aim = typeof source === 'object' ? source : null;
    for (const a of this.agents) {
      if (!a.active || a.stunned) continue;
      const dx = p.x - a.x, dz = p.z - a.z;
      const distance = Math.hypot(dx, dz);
      if (aim && dx * Math.sin(aim.yaw) + dz * Math.cos(aim.yaw) < distance * Math.cos(BLAST_ANGLE)) continue;
      if (Math.hypot(dx, p.y - a.y, dz) > radius || !this.clear(a, p)) continue;
      a.yaw = Math.atan2(dx, dz);
      a.stunned = source === 'grab' ? 1.3 : 2.6;
      a.reach = 0;
      if (source !== 'grab') {
        // Cosmetic only: the same cone and repulsion apply at every camera pitch.
        const lateral = aim ? Math.sin(a.yaw - aim.yaw) : 0;
        const tilt = aim ? aim.pitch + Math.atan2(p.y - a.y, Math.max(1, distance)) : 0;
        const side = Math.abs(lateral) > 0.03 ? Math.sign(lateral) : (a.index % 2 ? 1 : -1);
        const zone = source === 'flames' || tilt < -0.32 ? 'low' : tilt > 0.02 ? 'high'
          : Math.abs(lateral) > 0.22 ? 'side' : 'center';
        a.reaction = { zone, side, start: this.time };
        this.repelled++;
        this.onRepel?.(a, a.reaction);
      }
    }
  }

  private place(a: Agent, rider: Rider, opening?: number) {
    const p = rider.position;
    const angle = rider.yaw + (opening ?? OPENING[this.spawnCount++ % OPENING.length]);
    for (let i = 0; i < 9; i++) {
      const distance = opening === undefined ? 17 + i % 4 : 7 + a.index * 2;
      const x = p.x - Math.sin(angle + i * 2.4) * distance;
      const z = p.z - Math.cos(angle + i * 2.4) * distance;
      const ground = this.world.raycast({ x, y: p.y + 2, z }, DOWN, 10);
      if (!ground || ground.normal.y < 0.78 || this.world.overlapSphere({ x, y: ground.point.y + 1, z }, 0.44)) continue;
      if (this.agents.some(b => b.active && b !== a && Math.hypot(x - b.x, z - b.z) < 2)) continue;
      if (a.active) a.appearance = this.nextLook++;
      Object.assign(a, { x, y: ground.point.y, z, yaw: Math.atan2(p.x - x, p.z - z), active: true, blocked: 0, stunned: 0, reaction: null, reach: 0 });
      return;
    }
    a.active = false;
    a.retry = 0.5;
  }

  private chase(a: Agent, rider: Rider, dt: number) {
    const p = rider.position;
    const distance = Math.hypot(p.x - a.x, p.z - a.z);
    if (distance > 36 || a.blocked > 1.6) {
      this.place(a, rider);
      return;
    }
    const stunned = a.stunned > 0;
    if (!stunned) {
      const lead = Math.min(0.85, distance * 0.07) * (a.index % 2);
      let dx = p.x - a.x + rider.velocity.x * lead;
      let dz = p.z - a.z + rider.velocity.z * lead;
      for (const b of this.agents) {
        if (b === a || !b.active) continue;
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        if (d > 0 && d < 1.5) {
          dx += (a.x - b.x) * (1.5 - d) / d;
          dz += (a.z - b.z) * (1.5 - d) / d;
        }
      }
      a.yaw = Math.atan2(dx, dz);
    }
    const speed = stunned ? -Math.max(0, a.stunned - 2) * 22 : Math.min(4.7 + this.time * 0.061 + a.index * 0.28, (distance - 0.94) / dt);
    if (Math.abs(speed) < 0.01) return;
    const side = a.index % 2 ? 1 : -1;
    for (const turn of stunned ? [0] : [0, side * 1.2, -side * 1.2, side * 1.64]) {
      const x = a.x + Math.sin(a.yaw + turn) * speed * dt;
      const z = a.z + Math.cos(a.yaw + turn) * speed * dt;
      if (this.world.overlapSphere({ x, y: a.y + 0.93, z }, 0.32)) continue;
      const g = this.world.raycast({ x, y: a.y + 0.65, z }, DOWN, 2.5);
      if (!g || g.normal.y < 0.55) continue;
      a.x = x;
      a.z = z;
      a.y = g.point.y;
      a.stride += speed * dt * 2.5;
      a.blocked = turn === 0 ? 0 : a.blocked + dt;
      return;
    }
    if (!stunned) a.blocked += dt;
  }
}
