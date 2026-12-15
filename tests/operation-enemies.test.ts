import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type {
  ArenaDefinition,
  BossDefinition,
  ElementId,
  EnemyArchetypeDef,
  EnemyArchetypeId,
  EnemySnapshot,
  Vec3,
  WaveDef,
} from '../src/contracts';
import {
  BOSS_ATTACKS,
  BOSS_BY_CHAPTER,
  BOSS_BY_ID,
  BOSS_DEFINITIONS,
  BOSS_IDS,
  getBoss,
  getBossForChapter,
} from '../src/operation/bosses';
import {
  ENEMY_ARCHETYPES,
  ENEMY_ARCHETYPE_IDS,
  ENEMY_BY_ID,
  EnemySystem,
  getEnemyArchetype,
  isHumanoidEnemy,
  type EnemySystemEvent,
  type EnemySystemQuality,
} from '../src/operation/enemies';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const DT = 1 / 60;
const EXPECTED_ARCHETYPE_IDS = [
  'goon',
  'enforcer',
  'robot_guard',
  'drone',
  'shield_robot',
  'heavy_mech',
  'rival_skater',
  'jetpack',
  'rollerblade',
  'elite_agent',
];
const EXPECTED_BOSS_IDS = [
  'fun-police-commissioner',
  'forklift-king',
  'senator-no-fun',
  'admiral-buzzkill',
  'supreme-director-null',
];
const EXPECTED_CHAPTERS = ['ch1', 'ch2', 'ch3', 'ch4', 'ch5'];
const ALL_BEHAVIORS = ['chase', 'ranged', 'strafe', 'hover', 'shield', 'charge', 'rush', 'fly', 'mech'];

function makeArena(overrides: Partial<ArenaDefinition> = {}): ArenaDefinition {
  return {
    id: 'test-arena',
    name: 'Test Arena',
    center: { x: 0, y: 0, z: 0 },
    radius: 30,
    floorY: 0,
    preset: 'open',
    playerSpawn: { x: 0, y: 0, z: 6 },
    enemySpawns: [
      { x: -8, y: 0, z: -6 },
      { x: 8, y: 0, z: -6 },
      { x: 0, y: 0, z: -10 },
      { x: -12, y: 0, z: 6 },
      { x: 12, y: 0, z: 6 },
    ],
    ...overrides,
  };
}

interface DamageRecord {
  amount: number;
  from: Vec3;
  sourceId: string;
  at: number;
}

interface Harness {
  sys: EnemySystem;
  events: EnemySystemEvent[];
  damage: DamageRecord[];
  readonly time: number;
  step(dt?: number, player?: Vec3, extra?: { timeScale?: number; bulletTime?: boolean }): void;
  run(seconds: number, player?: Vec3, dt?: number): void;
  runUntil(predicate: () => boolean, maxSeconds?: number, dt?: number, player?: Vec3): boolean;
}

function makeHarness(
  opts: { scene?: THREE.Scene; quality?: EnemySystemQuality } = {},
  arena: ArenaDefinition | null = makeArena(),
): Harness {
  const events: EnemySystemEvent[] = [];
  const damage: DamageRecord[] = [];
  const clock = { time: 0 };
  const origin: Vec3 = { x: 0, y: 0, z: 0 };
  const sys = new EnemySystem({
    scene: opts.scene,
    quality: opts.quality ?? 'high',
    onEvent: (e) => events.push(e),
    onPlayerDamage: (amount, from, sourceId) =>
      damage.push({ amount, from: { x: from.x, y: from.y, z: from.z }, sourceId, at: clock.time }),
  });
  if (arena) sys.setArena(arena);
  const h: Harness = {
    sys,
    events,
    damage,
    get time() {
      return clock.time;
    },
    step(dt = DT, player: Vec3 = origin, extra?: { timeScale?: number; bulletTime?: boolean }) {
      clock.time += dt;
      sys.update(dt, {
        playerPosition: { x: player.x, y: player.y, z: player.z },
        playerVelocity: { x: 0, y: 0, z: 0 },
        playerYaw: 0,
        timeScale: extra?.timeScale,
        bulletTime: extra?.bulletTime,
      });
    },
    run(seconds: number, player: Vec3 = origin, dt = DT) {
      const n = Math.max(1, Math.round(seconds / dt));
      for (let i = 0; i < n; i++) h.step(dt, player);
    },
    runUntil(predicate: () => boolean, maxSeconds = 15, dt = DT, player: Vec3 = origin) {
      const n = Math.ceil(maxSeconds / dt);
      for (let i = 0; i < n; i++) {
        if (predicate()) return true;
        h.step(dt, player);
      }
      return predicate();
    },
  };
  return h;
}

function expectFiniteSnapshot(snap: EnemySnapshot): void {
  for (const v of [snap.position.x, snap.position.y, snap.position.z, snap.velocity.x, snap.velocity.y, snap.velocity.z, snap.yaw, snap.health, snap.maxHealth, snap.telegraph]) {
    expect(Number.isFinite(v)).toBe(true);
  }
  expect(snap.telegraph).toBeGreaterThanOrEqual(0);
  expect(snap.telegraph).toBeLessThanOrEqual(1);
  expect(snap.health).toBeGreaterThanOrEqual(0);
  expect(snap.maxHealth).toBeGreaterThan(0);
  expect(['spawn', 'idle', 'chase', 'attack', 'telegraph', 'stagger', 'dead']).toContain(snap.state);
}

function dist2D(a: Readonly<Vec3>, b: Readonly<Vec3>): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function countActorMeshes(sys: EnemySystem): number {
  let meshes = 0;
  for (const child of sys.group.children) {
    if (child.name === 'enemy-projectiles' || child.name === 'enemy-ground-telegraphs' || child.name === 'actor-telegraph-ring') continue;
    child.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes++;
    });
  }
  return meshes;
}

// ---------------------------------------------------------------------------
// Data: archetypes & bosses
// ---------------------------------------------------------------------------

describe('NULL FRONT enemy archetypes', () => {
  it('exports exactly 10 distinct, complete archetypes across every non-boss behavior', () => {
    expect(ENEMY_ARCHETYPES).toHaveLength(10);
    expect(ENEMY_ARCHETYPES.map((a) => a.id)).toEqual(EXPECTED_ARCHETYPE_IDS);
    expect(ENEMY_ARCHETYPE_IDS).toEqual(EXPECTED_ARCHETYPE_IDS);
    expect(new Set(ENEMY_ARCHETYPES.map((a) => a.id)).size).toBe(10);
    expect(new Set(ENEMY_ARCHETYPES.map((a) => a.name)).size).toBe(10);
    expect(new Set(ENEMY_ARCHETYPES.map((a) => a.title)).size).toBe(10);
    expect(new Set(ENEMY_ARCHETYPES.map((a) => a.silhouette)).size).toBe(10);

    for (const def of ENEMY_ARCHETYPES) {
      expect(def.name.length).toBeGreaterThan(3);
      expect(def.title.length).toBeGreaterThan(3);
      expect(def.description.length).toBeGreaterThan(30);
      expect(ALL_BEHAVIORS).toContain(def.behavior);
      for (const field of ['health', 'speed', 'radius', 'height', 'damage', 'attackRange', 'attackCooldown', 'telegraphTime', 'score', 'styleReward'] as const) {
        expect(Number.isFinite(def[field]), `${def.id}.${field}`).toBe(true);
        expect(def[field], `${def.id}.${field}`).toBeGreaterThan(0);
      }
      expect(def.telegraphTime).toBeGreaterThanOrEqual(0.4);
      expect(def.telegraphTime).toBeLessThanOrEqual(1.2);
      expect(def.attackCooldown).toBeGreaterThan(def.telegraphTime);
      expect(def.colors.body).toMatch(HEX_RE);
      expect(def.colors.accent).toMatch(HEX_RE);
      expect(def.colors.emissive).toMatch(HEX_RE);
      expect(ENEMY_BY_ID[def.id]).toBe(def);
      expect(getEnemyArchetype(def.id)).toBe(def);
    }

    // Every non-boss behavior is represented.
    const behaviors = new Set(ENEMY_ARCHETYPES.map((a) => a.behavior));
    for (const behavior of ALL_BEHAVIORS) expect(behaviors.has(behavior as EnemyArchetypeDef['behavior'])).toBe(true);

    expect(getEnemyArchetype('not-a-thing')).toBeNull();
    expect(getEnemyArchetype('boss')).toBeNull();
  });

  it('builds a lightweight procedural 3D model (6-15 primitives) with finite transforms for every archetype', () => {
    const arena = makeArena();
    for (const def of ENEMY_ARCHETYPES) {
      const scene = new THREE.Scene();
      const sys = new EnemySystem({ scene, quality: 'high' });
      try {
        sys.setArena(arena);
        const snap = sys.spawnEnemy(def.id, { x: 0, y: 0, z: -4 });
        // Run a few frames so spawn/pop/telegraph/walk animation transforms are exercised.
        for (let i = 0; i < 40; i++) {
          sys.update(DT, {
            playerPosition: { x: 0, y: 0, z: 0 },
            playerVelocity: { x: 0, y: 0, z: 0 },
            playerYaw: 0,
          });
        }
        const meshes = countActorMeshes(sys);
        expect(meshes, `${def.id} primitive count`).toBeGreaterThanOrEqual(6);
        expect(meshes, `${def.id} primitive count`).toBeLessThanOrEqual(15);
        const actorRoot = sys.group.children.find(
          (c) => c.name !== 'enemy-projectiles' && c.name !== 'enemy-ground-telegraphs' && c.name !== 'actor-telegraph-ring',
        );
        expect(actorRoot, `${def.id} model root`).toBeDefined();
        expect(actorRoot!.children.length).toBeGreaterThanOrEqual(1);
        sys.group.traverse((obj) => {
          for (const n of [...obj.position.toArray(), ...obj.rotation.toArray().slice(0, 3), ...obj.scale.toArray()] as number[]) {
            if (typeof n === 'number') expect(Number.isFinite(n), `${def.id} non-finite transform`).toBe(true);
          }
        });
        expect(sys.getSnapshots().find((s) => s.id === snap.id)).toBeDefined();
      } finally {
        sys.dispose();
      }
    }
  });
});

describe('NULL FRONT boss definitions', () => {
  it('exports exactly 5 bosses with 3 ordered phases, attack kits and rewards', () => {
    expect(BOSS_DEFINITIONS).toHaveLength(5);
    expect(BOSS_DEFINITIONS.map((b) => b.id)).toEqual(EXPECTED_BOSS_IDS);
    expect(BOSS_IDS).toEqual(EXPECTED_BOSS_IDS);
    expect(BOSS_DEFINITIONS.map((b) => b.chapterId)).toEqual(EXPECTED_CHAPTERS);
    expect(new Set(BOSS_DEFINITIONS.map((b) => b.model)).size).toBe(5);

    for (const boss of BOSS_DEFINITIONS) {
      expect(boss.name.length).toBeGreaterThan(3);
      expect(boss.title.length).toBeGreaterThan(3);
      expect(boss.tagline.length).toBeGreaterThan(5);
      expect(boss.description.length).toBeGreaterThan(40);
      expect(boss.defeatLine.length).toBeGreaterThan(8);
      for (const field of ['health', 'radius', 'height', 'score', 'styleReward'] as const) {
        expect(Number.isFinite(boss[field]), `${boss.id}.${field}`).toBe(true);
        expect(boss[field]).toBeGreaterThan(0);
      }
      expect(boss.colors.body).toMatch(HEX_RE);
      expect(boss.colors.accent).toMatch(HEX_RE);
      expect(boss.colors.emissive).toMatch(HEX_RE);

      expect(boss.phases).toHaveLength(3);
      expect(boss.phases.map((p) => p.index)).toEqual([0, 1, 2]);
      expect(boss.phases[0].healthThreshold).toBe(1);
      expect(boss.phases[1].healthThreshold).toBeLessThan(boss.phases[0].healthThreshold);
      expect(boss.phases[2].healthThreshold).toBeLessThan(boss.phases[1].healthThreshold);
      expect(boss.phases[2].healthThreshold).toBeGreaterThan(0);
      for (const phase of boss.phases) {
        expect(phase.name.length).toBeGreaterThan(3);
        expect(phase.taunt.length).toBeGreaterThan(8);
        expect(phase.speedMul).toBeGreaterThanOrEqual(1);
        expect(phase.damageMul).toBeGreaterThanOrEqual(1);
        expect(Number.isFinite(phase.speedMul)).toBe(true);
        expect(Number.isFinite(phase.damageMul)).toBe(true);
        expect(phase.attacks.length).toBeGreaterThan(0);
        for (const attack of phase.attacks) expect(boss.attacks).toContain(attack);
      }
      // Later phases hit at least as hard / fast as earlier ones.
      expect(boss.phases[1].speedMul).toBeGreaterThanOrEqual(boss.phases[0].speedMul);
      expect(boss.phases[2].speedMul).toBeGreaterThanOrEqual(boss.phases[1].speedMul);
      expect(boss.phases[2].damageMul).toBeGreaterThanOrEqual(boss.phases[1].damageMul);

      // All canonical attacks are used somewhere across the three phases.
      const used = new Set(boss.phases.flatMap((p) => p.attacks));
      for (const attack of boss.attacks) expect(used.has(attack)).toBe(true);

      // Rewards.
      expect(boss.rewards.xp).toBeGreaterThan(0);
      expect(boss.rewards.currency).toBeGreaterThan(0);
      expect(Array.isArray(boss.rewards.unlocks)).toBe(true);
      expect(boss.rewards.unlocks.length).toBeGreaterThan(0);
      expect(boss.rewards.ratingBonus).toBeDefined();
      const rb = boss.rewards.ratingBonus!;
      expect(rb.s).toBeGreaterThan(rb.a);
      expect(rb.a).toBeGreaterThan(rb.b);
      expect(rb.b).toBeGreaterThan(0);

      expect(BOSS_BY_ID[boss.id]).toBe(boss);
      expect(BOSS_BY_CHAPTER[boss.chapterId]).toBe(boss);
      expect(getBoss(boss.id)).toBe(boss);
      expect(getBossForChapter(boss.chapterId)).toBe(boss);
    }

    expect(getBoss('nope')).toBeNull();
    expect(getBoss('__proto__')).toBeNull();
    expect(getBossForChapter('ch6')).toBeNull();
    // Lookup tables agree with the canonical attack names exported for EnemySystem.
    for (const id of EXPECTED_BOSS_IDS) {
      expect(Object.keys(BOSS_ATTACKS)).toContain(id);
      const boss = BOSS_BY_ID[id] as BossDefinition;
      for (const name of Object.values(BOSS_ATTACKS[id as keyof typeof BOSS_ATTACKS])) {
        expect(boss.attacks).toContain(name);
      }
    }
  });

  it('maps each boss to its signature kit and chapter', () => {
    const chapters = Object.fromEntries(BOSS_DEFINITIONS.map((b) => [b.chapterId, b]));
    expect(chapters.ch1.model).toBe('commissioner');
    expect(chapters.ch2.model).toBe('forklift-king');
    expect(chapters.ch3.model).toBe('senator');
    expect(chapters.ch4.model).toBe('admiral');
    expect(chapters.ch5.model).toBe('supreme-director');

    const ch1Attacks = chapters.ch1.phases.flatMap((p) => p.attacks);
    expect(ch1Attacks).toContain('Whistle Shockwave');
    expect(ch1Attacks).toContain('Riot Shield Dash');
    expect(ch1Attacks).toContain('Ticket Barrage');

    const ch2Attacks = chapters.ch2.phases.flatMap((p) => p.attacks);
    expect(ch2Attacks).toContain('Forklift Charge');
    expect(ch2Attacks).toContain('Crate Barrage');
    expect(ch2Attacks).toContain('Hydraulic Slam');

    const ch3Attacks = chapters.ch3.phases.flatMap((p) => p.attacks);
    expect(ch3Attacks).toContain('Filibuster Beam Barrage');
    expect(ch3Attacks).toContain('Podium Shield');
    expect(ch3Attacks).toContain('Lobbyist Drones');

    const ch4Attacks = chapters.ch4.phases.flatMap((p) => p.attacks);
    expect(ch4Attacks).toContain('Broadside Barrage');
    expect(ch4Attacks).toContain('Anchor Slam');
    expect(ch4Attacks).toContain('Fog Wall');

    const ch5Attacks = chapters.ch5.phases.flatMap((p) => p.attacks);
    expect(ch5Attacks).toContain('Null Orb Barrage');
    expect(ch5Attacks).toContain('Platform Shockwave');
    const clones = ch5Attacks.find((a) => /clone/i.test(a) || /drone/i.test(a));
    expect(clones).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// EnemySystem lifecycle, spawning, arena
// ---------------------------------------------------------------------------

describe('EnemySystem — lifecycle, spawning and arena bounds', () => {
  it('attaches to the scene, spawns waves + bosses, and disposes cleanly', () => {
    const scene = new THREE.Scene();
    const h = makeHarness({ scene, quality: 'medium' }, null);
    expect(h.sys.group.parent).toBe(scene);
    const arena = makeArena();
    h.sys.setArena(arena);

    const wave: WaveDef = {
      id: 'wave-test',
      label: 'Test Wave',
      entries: [
        { archetypeId: 'goon', count: 2 },
        { archetypeId: 'drone', count: 1 },
        { archetypeId: 'enforcer', count: 1 },
      ],
    };
    const ids = h.sys.spawnWave(wave, arena);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    expect(h.sys.getAliveCount()).toBe(4);
    const snaps = h.sys.getSnapshots();
    expect(snaps.map((s) => s.id)).toEqual(ids);
    const byId = new Map(snaps.map((s) => [s.id, s]));
    for (const snap of snaps) {
      expectFiniteSnapshot(snap);
      expect(snap.alive).toBe(true);
      expect(snap.isBoss).toBe(false);
      expect(snap.state).toBe('spawn');
      const def = ENEMY_BY_ID[snap.archetypeId];
      expect(snap.maxHealth).toBe(def.health);
      expect(snap.health).toBe(def.health);
      expect(dist2D(snap.position, arena.center)).toBeLessThanOrEqual(arena.radius);
      if (snap.archetypeId === 'drone') expect(snap.position.y).toBeGreaterThan(arena.floorY + 2);
      else expect(snap.position.y).toBe(arena.floorY);
    }
    // Wave spawn anchors are center-relative and never dumped on the player's spawn.
    const playerSpawn = { x: arena.center.x + arena.playerSpawn.x, y: 0, z: arena.center.z + arena.playerSpawn.z };
    for (const snap of snaps) {
      expect(dist2D(snap.position, playerSpawn)).toBeGreaterThanOrEqual(4);
    }

    // Procedural 3D models exist for every spawned enemy.
    expect(countActorMeshes(h.sys)).toBeGreaterThanOrEqual(snaps.length * 6);
    expect(h.sys.group.getObjectByName('streetBody')?.getObjectByName('head')).toBeDefined();
    expect(h.sys.group.children.length).toBeGreaterThan(2);

    // Boss spawning.
    const bossSnap = h.sys.spawnBoss('senator-no-fun', arena);
    expect(bossSnap).not.toBeNull();
    expect(bossSnap!.isBoss).toBe(true);
    expect(bossSnap!.archetypeId).toBe('boss');
    expect(bossSnap!.bossId).toBe('senator-no-fun');
    expect(bossSnap!.bossPhase).toBe(1);
    expect(bossSnap!.name).toBe('Senator No-Fun');
    expect(bossSnap!.alive).toBe(true);
    expect(h.sys.spawnBoss('does-not-exist', arena)).toBeNull();
    expect(h.sys.getAliveCount()).toBe(5);

    const hud = h.sys.getBossHud();
    expect(hud).not.toBeNull();
    expect(hud!.id).toBe('senator-no-fun');
    expect(hud!.name).toBe('Senator No-Fun');
    expect(hud!.title).toBe(BOSS_BY_ID['senator-no-fun'].title);
    expect(hud!.health).toBe(BOSS_BY_ID['senator-no-fun'].health);
    expect(hud!.maxHealth).toBe(BOSS_BY_ID['senator-no-fun'].health);
    expect(hud!.phase).toBe(1);
    expect(hud!.phaseName).toBe(BOSS_BY_ID['senator-no-fun'].phases[0].name);

    // spawned events were emitted for everything.
    const spawned = h.events.filter((e): e is Extract<EnemySystemEvent, { type: 'enemy:spawned' }> => e.type === 'enemy:spawned');
    expect(spawned).toHaveLength(5);
    expect(spawned.filter((e) => e.boss).map((e) => e.bossId)).toEqual(['senator-no-fun']);

    // clear() empties actors and pool FX but keeps the system usable.
    h.sys.clear();
    expect(h.sys.getAliveCount()).toBe(0);
    expect(h.sys.getSnapshots()).toHaveLength(0);
    expect(h.sys.getBossHud()).toBeNull();
    expect(h.sys.getProjectiles()).toHaveLength(0);
    expect(h.sys.group.children.length).toBe(2);
    const again = h.sys.spawnEnemy('goon', { x: 2, y: 0, z: -2 });
    expect(again.alive).toBe(true);
    expect(h.sys.getAliveCount()).toBe(1);
    // IDs are never reused after clear().
    expect(ids).not.toContain(again.id);

    // dispose() cleans pools, actor resources, scene membership and is idempotent.
    h.sys.dispose();
    expect(h.sys.group.children.length).toBe(0);
    expect(h.sys.group.parent).toBeNull();
    expect(scene.children).not.toContain(h.sys.group);
    expect(() => h.sys.dispose()).not.toThrow();
    expect(() => h.sys.update(DT, { playerPosition: { x: 0, y: 0, z: 0 }, playerVelocity: { x: 0, y: 0, z: 0 }, playerYaw: 0 })).not.toThrow();
    expect(h.sys.getProjectiles()).toEqual([]);
    expect(h.sys.getSnapshots()).toEqual([]);
    expect(h.sys.spawnBoss('fun-police-commissioner', arena)).toBeNull();
  });

  it('clamps spawns and chasing enemies to the arena radius and floor height', () => {
    const arena = makeArena({
      center: { x: 10, y: 0, z: -4 },
      radius: 9,
      floorY: 2.5,
      playerSpawn: { x: 0, y: 0, z: 3 },
      enemySpawns: [
        { x: 50, y: 0, z: 50 },
        { x: -6, y: 0, z: -5 },
        { x: 0, y: 0, z: 2 },
      ],
    });
    const h = makeHarness({}, arena);
    const outside = h.sys.spawnEnemy('goon', { x: 200, y: 0, z: 200 });
    expectFiniteSnapshot(outside);
    expect(outside.position.y).toBe(arena.floorY);
    expect(dist2D(outside.position, arena.center)).toBeLessThanOrEqual(arena.radius);

    h.sys.clear();
    const wave: WaveDef = {
      id: 'clamp-wave',
      label: 'Clamp',
      entries: [
        { archetypeId: 'goon', count: 4 },
        { archetypeId: 'rival_skater', count: 2 },
        { archetypeId: 'drone', count: 2 },
        { archetypeId: 'jetpack', count: 1 },
        { archetypeId: 'heavy_mech', count: 2 },
      ],
    };
    const ids = h.sys.spawnWave(wave, arena);
    expect(ids).toHaveLength(11);

    // Player lures everything far outside the circle for 8 seconds.
    const farPlayer = { x: arena.center.x + 60, y: arena.floorY, z: arena.center.z + 40 };
    for (let i = 0; i < 8 * 60; i++) {
      h.step(DT, farPlayer);
      if (i % 30 === 0) {
        for (const snap of h.sys.getSnapshots()) {
          expectFiniteSnapshot(snap);
          const def = ENEMY_BY_ID[snap.archetypeId];
          const maxR = arena.radius - def.radius + 0.05;
          expect(dist2D(snap.position, arena.center), `${snap.id} escaped arena`).toBeLessThanOrEqual(maxR);
          // Height: flyers hover above the raised floor, ground units stay on it.
          if (snap.archetypeId === 'drone' || snap.archetypeId === 'jetpack') {
            expect(snap.position.y).toBeGreaterThan(arena.floorY + 2.5);
          } else {
            expect(snap.position.y).toBeCloseTo(arena.floorY, 6);
          }
        }
      }
    }

    // Moving the arena re-homes survivors.
    const newArena = makeArena({ center: { x: -20, y: 0, z: 15 }, radius: 12, floorY: 4 });
    h.sys.setArena(newArena);
    for (const snap of h.sys.getSnapshots()) {
      expect(dist2D(snap.position, newArena.center)).toBeLessThanOrEqual(newArena.radius);
      expect(snap.position.y === newArena.floorY || snap.position.y > newArena.floorY + 2.5).toBe(true);
    }
    // setArena(null) leaves the system in an open play space without throwing.
    expect(() => h.sys.setArena(null)).not.toThrow();
    h.run(0.5, { x: 0, y: 0, z: 0 });
    for (const snap of h.sys.getSnapshots()) expectFiniteSnapshot(snap);
    h.sys.dispose();
  });
});

// ---------------------------------------------------------------------------
// State machine, telegraphs, attacks
// ---------------------------------------------------------------------------

describe('EnemySystem — FSM, telegraphs and attacks', () => {
  it('melee goon telegraphs before lunging and only damages after the telegraph completes', () => {
    const h = makeHarness();
    const snap = h.sys.spawnEnemy('goon', { x: 0, y: 0, z: 3.2 });
    const def = ENEMY_BY_ID['goon'];
    const seenStates = new Set<string>();
    const telegraphValues: number[] = [];
    let firstTelegraphAt = -1;
    let damageBeforeTelegraph = false;

    for (let i = 0; i < 5 * 60; i++) {
      h.step(DT);
      const s = h.sys.getSnapshots().find((e) => e.id === snap.id);
      if (!s) break;
      expectFiniteSnapshot(s);
      seenStates.add(s.state);
      if (s.state === 'telegraph') {
        telegraphValues.push(s.telegraph);
        if (firstTelegraphAt < 0) firstTelegraphAt = h.time;
      }
      const telEvt = h.events.find((e) => e.type === 'enemy:telegraph' && e.id === snap.id);
      if (telEvt && h.damage.length > 0) {
        const atkEvt = h.events.find((e) => e.type === 'enemy:attack' && e.id === snap.id);
        if (!atkEvt) damageBeforeTelegraph = true;
      }
    }

    expect(firstTelegraphAt).toBeGreaterThan(0.5); // spawn + approach first
    expect(seenStates.has('spawn')).toBe(true);
    expect(seenStates.has('chase')).toBe(true);
    expect(seenStates.has('telegraph')).toBe(true);
    expect(seenStates.has('attack')).toBe(true);
    // Telegraph progress is exposed, bounded and monotonic within a telegraph.
    expect(telegraphValues.length).toBeGreaterThan(5);
    for (const v of telegraphValues) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(telegraphValues.some((v) => v > 0.1 && v < 0.9)).toBe(true);
    expect(Math.max(...telegraphValues)).toBeGreaterThan(0.85);

    // Event order: telegraph -> attack -> damage callback, with the configured warning window.
    const telEvents = h.events.filter((e) => e.type === 'enemy:telegraph' && e.id === snap.id);
    const atkEvents = h.events.filter((e) => e.type === 'enemy:attack' && e.id === snap.id);
    expect(telEvents.length).toBeGreaterThanOrEqual(1);
    expect(atkEvents.length).toBeGreaterThanOrEqual(1);
    expect(damageBeforeTelegraph).toBe(false);
    expect(h.damage.length).toBeGreaterThanOrEqual(1);
    expect(h.damage[0].sourceId).toBe(snap.id);
    expect(h.damage[0].amount).toBe(def.damage);
    expect(h.damage[0].at).toBeGreaterThan(firstTelegraphAt + def.telegraphTime - 0.05);
    expect(Number.isFinite(h.damage[0].from.x + h.damage[0].from.y + h.damage[0].from.z)).toBe(true);

    const telIndex = h.events.findIndex((e) => e.type === 'enemy:telegraph' && e.id === snap.id);
    const atkIndex = h.events.findIndex((e) => e.type === 'enemy:attack' && e.id === snap.id);
    const teleEvt = h.events[telIndex] as Extract<EnemySystemEvent, { type: 'enemy:telegraph' }>;
    expect(teleEvt.duration).toBeCloseTo(def.telegraphTime, 5);
    expect(teleEvt.boss).toBe(false);
    expect(teleEvt.position).toEqual({ x: expect.any(Number), y: expect.any(Number), z: expect.any(Number) });
    expect(telIndex).toBeGreaterThanOrEqual(0);
    expect(atkIndex).toBeGreaterThan(telIndex);
    h.sys.dispose();
  });

  it('every archetype completes a telegraph, attacks and can damage a stationary player', () => {
    for (const def of ENEMY_ARCHETYPES) {
      const h = makeHarness();
      const snap = h.sys.spawnEnemy(def.id, { x: 0, y: 0, z: -7 });
      let sawTelegraphState = false;
      let sawAttackState = false;
      for (let i = 0; i < 14 * 60; i++) {
        h.step(DT);
        const s = h.sys.getSnapshots().find((e) => e.id === snap.id);
        expect(s).toBeDefined();
        expectFiniteSnapshot(s!);
        if (s!.state === 'telegraph') sawTelegraphState = true;
        if (s!.state === 'attack') sawAttackState = true;
        if (h.damage.some((d) => d.sourceId === snap.id)) break;
      }
      const tel = h.events.filter((e) => e.type === 'enemy:telegraph' && e.id === snap.id);
      const atk = h.events.filter((e) => e.type === 'enemy:attack' && e.id === snap.id);
      const hits = h.damage.filter((d) => d.sourceId === snap.id);
      expect(tel.length, `${def.id} never telegraphed`).toBeGreaterThanOrEqual(1);
      expect(atk.length, `${def.id} never attacked`).toBeGreaterThanOrEqual(1);
      expect(sawTelegraphState, `${def.id} never entered telegraph state`).toBe(true);
      expect(sawAttackState || hits.length > 0, `${def.id} never attacked`).toBe(true);
      expect(hits.length, `${def.id} never damaged the player`).toBeGreaterThanOrEqual(1);
      expect(hits[0].amount).toBeGreaterThan(0);
      expect(Number.isFinite(hits[0].amount)).toBe(true);
      h.sys.dispose();
    }
  });

  it('ranged enforcer fires a visible slow projectile that hits within 0.6m and reports the source', () => {
    const h = makeHarness();
    const snap = h.sys.spawnEnemy('enforcer', { x: 0, y: 0, z: -8 });
    const def = ENEMY_BY_ID['enforcer'];
    let maxProjectiles = 0;
    let projectileSeenBeforeAttack = false;

    for (let i = 0; i < 8 * 60; i++) {
      h.step(DT);
      const projectiles = h.sys.getProjectiles();
      maxProjectiles = Math.max(maxProjectiles, projectiles.length);
      if (projectiles.length > 0) {
        const atk = h.events.find((e) => e.type === 'enemy:attack' && e.id === snap.id);
        if (!atk) projectileSeenBeforeAttack = true;
        for (const p of projectiles) {
          expectFiniteSnapshot({
            id: p.id,
            archetypeId: 'enforcer',
            name: '',
            position: p.position,
            velocity: p.velocity,
            yaw: 0,
            health: 1,
            maxHealth: 1,
            state: 'chase',
            isBoss: false,
            telegraph: 0,
            alive: true,
          });
          expect(p.active).toBe(true);
        }
      }
      if (h.damage.some((d) => d.sourceId === snap.id)) break;
    }

    expect(maxProjectiles).toBeGreaterThanOrEqual(1);
    expect(projectileSeenBeforeAttack).toBe(false);
    const projEvents = h.events.filter((e): e is Extract<EnemySystemEvent, { type: 'enemy:projectile' }> => e.type === 'enemy:projectile');
    expect(projEvents.some((e) => e.status === 'spawn' && e.ownerId === snap.id)).toBe(true);
    const hitEvt = projEvents.find((e) => e.status === 'hit' && e.ownerId === snap.id);
    expect(hitEvt).toBeDefined();
    const hit = h.damage.find((d) => d.sourceId === snap.id);
    expect(hit).toBeDefined();
    expect(hit!.amount).toBe(def.damage);
    // Projectile hit position is within the 0.6m hit sphere around the player's torso.
    const torso = { x: 0, y: 0.92, z: 0 };
    const d = Math.hypot(hitEvt!.position.x - torso.x, hitEvt!.position.y - torso.y, hitEvt!.position.z - torso.z);
    expect(d).toBeLessThanOrEqual(0.6 + 1e-6);
    h.sys.dispose();
  });

  it('elite agent mixes bursts and a telegraphed dash; heavy mech performs a ground slam AoE', () => {
    // Elite: wait until we observe both a burst and a dash telegraph from one actor.
    const eliteH = makeHarness();
    const elite = eliteH.sys.spawnEnemy('elite_agent', { x: 0, y: 0, z: -7 });
    for (let i = 0; i < 16 * 60; i++) eliteH.step(DT);
    const eliteAttacks = eliteH.events.filter((e): e is Extract<EnemySystemEvent, { type: 'enemy:attack' }> => e.type === 'enemy:attack' && e.id === elite.id).map((e) => e.attack);
    expect(eliteAttacks).toContain('agent-burst');
    expect(eliteAttacks).toContain('agent-dash');
    expect(eliteH.damage.some((d) => d.sourceId === elite.id)).toBe(true);
    eliteH.sys.dispose();

    // Heavy mech: player standing inside the slam ring at impact takes the AoE damage; far outside takes none.
    const near = makeHarness();
    const mechNear = near.sys.spawnEnemy('heavy_mech', { x: 0, y: 0, z: -3.6 });
    let slamEventAt = -1;
    let damageAtSlam = false;
    for (let i = 0; i < 6 * 60; i++) {
      near.step(DT);
      const atk = near.events.find((e) => e.type === 'enemy:attack' && e.id === mechNear.id && e.attack === 'ground-slam');
      if (atk && slamEventAt < 0) {
        slamEventAt = near.time;
        if (near.damage.some((d) => d.sourceId === mechNear.id)) damageAtSlam = true;
      }
      if (damageAtSlam) break;
    }
    expect(slamEventAt).toBeGreaterThan(0);
    expect(damageAtSlam).toBe(true);
    expect(near.damage[0].amount).toBe(ENEMY_BY_ID['heavy_mech'].damage);
    near.sys.dispose();

    // Same mech, but the player runs out of the ring and stays far away: no damage.
    const far = makeHarness();
    const mechFar = far.sys.spawnEnemy('heavy_mech', { x: 0, y: 0, z: -3.6 });
    for (let i = 0; i < 8 * 60; i++) far.step(DT, { x: 25, y: 0, z: 0 });
    expect(far.damage.filter((d) => d.sourceId === mechFar.id)).toHaveLength(0);
    // Sanity: the mech never reached the player.
    const mechSnap = far.sys.getSnapshots().find((s) => s.id === mechFar.id)!;
    expect(dist2D(mechSnap.position, { x: 25, y: 0, z: 0 })).toBeGreaterThan(10);
    far.sys.dispose();
  });
});

// ---------------------------------------------------------------------------
// Damage, shields, elements
// ---------------------------------------------------------------------------

describe('EnemySystem — localized impacts', () => {
  const spawn = { x: 0, y: 0, z: 18 };
  it.each([
    ['goon', 'head', 17.5], ['enforcer', 'torso', 10],
    ['elite_agent', 'leftArm', 7.5], ['jetpack', 'rightArm', 7.5],
    ['rival_skater', 'leftLeg', 8.5], ['rollerblade', 'rightLeg', 8.5],
  ] as const)('%s: %s applies its modifier, poses the joint and recovers', (id, hitZone, expected) => {
    const h = makeHarness();
    const enemy = h.sys.spawnEnemy(id, spawn);
    expect(isHumanoidEnemy(id)).toBe(true);
    const joint = h.sys.group.getObjectByName(hitZone)!;
    const result = h.sys.takeDamage(enemy.id, 10, { hitZone });
    expect(result?.damage).toBeCloseTo(expected);
    expect(h.events.at(-1)).toMatchObject({ type: 'enemy:damaged', hitZone, health: enemy.health - expected });
    h.run(0.067);
    if (hitZone === 'head' || hitZone === 'torso') {
      expect(joint.rotation.x).toBeGreaterThan(0.2);
    } else {
      const sign = hitZone.startsWith('left') ? -1 : 1;
      expect(sign * joint.position.x).toBeGreaterThan(0);
      expect(sign * joint.rotation.z).toBeGreaterThan(0.25);
      const opposite = (sign < 0 ? 'right' : 'left') + hitZone.replace(/^(left|right)/, '');
      expect(Math.abs(h.sys.group.getObjectByName(opposite)!.rotation.z)).toBeLessThan(0.15);
    }
    h.run(0.4);
    // Recovery returns to the character's own running, skating or flying pose.
    expect(Math.abs(joint.rotation.z)).toBeLessThan(0.15);
    expect(Math.abs(joint.rotation.x)).toBeLessThan(0.35);
    h.sys.dispose();
  });

  it('stumbles during pursuit, then resumes full speed without interrupting the FSM', () => {
    const h = makeHarness();
    const enemy = h.sys.spawnEnemy('goon', spawn);
    h.run(1.2);
    const speed = () => Math.abs(h.sys.getSnapshots()[0].velocity.z);
    const before = speed();
    expect(before).toBeGreaterThan(0);
    h.sys.takeDamage(enemy.id, 10, { hitZone: 'rightLeg' });
    h.run(0.1);
    expect(speed()).toBeLessThan(before / 2);
    expect(h.sys.getSnapshots()[0].state).toBe('chase');
    h.run(0.4);
    expect(speed()).toBeCloseTo(before);
    h.sys.dispose();
  });

  it('keeps splash, status ticks, unzoned hits, machines, guards and bosses unmodified', () => {
    const h = makeHarness();
    const opts = { hitZone: 'head', fromPosition: { x: 0, y: 0, z: 0 } } as const;
    for (const id of ['drone', 'heavy_mech', 'robot_guard', 'shield_robot', 'boss'] as const) {
      const enemy = h.sys.spawnEnemy(id, spawn);
      expect(isHumanoidEnemy(id)).toBe(false);
      const res = h.sys.takeDamage(enemy.id, 10, opts);
      expect(res?.damage).toBeCloseTo(id === 'shield_robot' ? 1.5 : 10);
      expect(h.events.at(-1)).not.toHaveProperty('hitZone');
    }
    const enemy = h.sys.spawnEnemy('elite_agent', spawn);
    expect(h.sys.takeDamage(enemy.id, 10, { ...opts, splash: true })?.damage).toBe(10);
    expect(h.sys.takeDamage(enemy.id, 10)?.damage).toBe(10);
    expect(h.sys.takeDamage(enemy.id, 10, { ...opts, crit: true, element: 'fire' })?.damage).toBeCloseTo(43.75);
    h.run(0.6);
    const hits = h.events.filter(e => e.type === 'enemy:damaged' && e.id === enemy.id);
    expect(hits.map(e => 'hitZone' in e ? e.hitZone : undefined)).toEqual([undefined, undefined, 'head', undefined]);
    expect(hits.at(-1)).toMatchObject({ damage: 0.6 });
    h.sys.dispose();
  });

  it('tips over on a finishing impact and cleans up on the normal defeat timeline', () => {
    const h = makeHarness();
    const enemy = h.sys.spawnEnemy('goon', spawn);
    const body = h.sys.group.getObjectByName('streetBody')!;
    expect(h.sys.takeDamage(enemy.id, 25, { hitZone: 'head' })?.killed).toBe(true);
    h.run(0.5);
    expect(body.rotation.x).toBeGreaterThan(1.3);
    h.run(0.3);
    expect(h.sys.group.getObjectByName('leftLeg')).toBeUndefined();
    expect(h.events.filter(e => e.type === 'enemy:defeated')).toHaveLength(1);
    h.sys.dispose();
  });
});

describe('EnemySystem — damage model', () => {
  it('shield robot blocks frontal shots, takes full rear/splash damage, and drops its guard when staggered', () => {
    const h = makeHarness();
    // Shield robot at (0,0,-6) initially faces the arena centre (0,0,0) = +Z.
    const snap = h.sys.spawnEnemy('shield_robot', { x: 0, y: 0, z: -6 });
    expect(snap.state).toBe('spawn');
    expect(snap.shield).toBe(1);
    const front = { x: 0, y: 1, z: -2 };
    const rear = { x: 0, y: 1, z: -10 };

    const blocked = h.sys.takeDamage(snap.id, 20, { fromPosition: front });
    expect(blocked).not.toBeNull();
    expect(blocked!.shieldBlocked).toBe(true);
    expect(blocked!.damage).toBeCloseTo(3, 6); // 85% reduction
    expect(blocked!.killed).toBe(false);
    let cur = h.sys.getSnapshots().find((s) => s.id === snap.id)!;
    expect(cur.health).toBeCloseTo(95 - 3, 5);

    // Rear hit: full damage.
    const flank = h.sys.takeDamage(snap.id, 20, { fromPosition: rear });
    expect(flank!.shieldBlocked).toBe(false);
    expect(flank!.damage).toBe(20);
    cur = h.sys.getSnapshots().find((s) => s.id === snap.id)!;
    expect(cur.health).toBeCloseTo(95 - 3 - 20, 5);

    // Splash damage ignores the frontal guard.
    const splash = h.sys.takeDamage(snap.id, 10, { fromPosition: front, splash: true });
    expect(splash!.shieldBlocked).toBe(false);
    expect(splash!.damage).toBe(10);

    // Hits without an origin are not treated as frontal.
    const blind = h.sys.takeDamage(snap.id, 5);
    expect(blind!.shieldBlocked).toBe(false);
    expect(blind!.damage).toBe(5);
    cur = h.sys.getSnapshots().find((s) => s.id === snap.id)!;
    expect(cur.health).toBeCloseTo(95 - 3 - 20 - 10 - 5, 5);

    // Gravity staggers and breaks the guard. The triggering frontal hit is still
    // reduced by the raised shield, but every follow-up hit while staggered goes through.
    const grav = h.sys.takeDamage(snap.id, 4, { element: 'gravity', fromPosition: front });
    expect(grav!.killed).toBe(false);
    expect(grav!.shieldBlocked).toBe(true);
    expect(grav!.damage).toBeCloseTo(4 * 1.1 * 0.15, 5);
    cur = h.sys.getSnapshots().find((s) => s.id === snap.id)!;
    expect(cur.state).toBe('stagger');
    expect(cur.shield).toBe(0);
    expect(cur.health).toBeCloseTo(95 - 3 - 20 - 10 - 5 - 4 * 1.1 * 0.15, 5);
    const whileStaggered = h.sys.takeDamage(snap.id, 10, { fromPosition: front });
    expect(whileStaggered!.shieldBlocked).toBe(false);
    expect(whileStaggered!.damage).toBe(10);

    // After the stagger expires the guard is raised again.
    for (let i = 0; i < 90; i++) h.step(DT, { x: 0, y: 0, z: 20 });
    cur = h.sys.getSnapshots().find((s) => s.id === snap.id)!;
    expect(cur.state).not.toBe('stagger');
    expect(cur.shield).toBe(1);
    const guardedAgain = h.sys.takeDamage(snap.id, 20, { fromPosition: front });
    expect(guardedAgain!.shieldBlocked).toBe(true);
    expect(guardedAgain!.damage).toBeCloseTo(3, 6);
    h.sys.dispose();
  });

  it('applies element modifiers: fire burn DoT, ice slow, shock chain, gravity stagger and quantum boss bonus', () => {
    // Fire: 25% extra immediate damage plus burn ticks over time.
    const fireH = makeHarness();
    const goon = fireH.sys.spawnEnemy('goon', { x: 0, y: 0, z: -12 });
    const fireRes = fireH.sys.takeDamage(goon.id, 20, { element: 'fire' });
    expect(fireRes!.damage).toBeCloseTo(25, 6);
    expect(fireRes!.killed).toBe(false);
    const beforeBurn = fireH.sys.getSnapshots().find((s) => s.id === goon.id)!.health;
    expect(beforeBurn).toBeCloseTo(40 - 25, 6);
    fireH.run(1.2, { x: 0, y: 0, z: 25 }, 1 / 30); // player far away
    const afterBurn = fireH.sys.getSnapshots().find((s) => s.id === goon.id)!;
    expect(afterBurn.health).toBeLessThan(beforeBurn - 1);
    expect(afterBurn.health).toBeGreaterThanOrEqual(0);
    const burnEvents = fireH.events.filter((e) => e.type === 'enemy:damaged' && e.element === 'fire' && e.id === goon.id);
    expect(burnEvents.length).toBeGreaterThanOrEqual(3);
    fireH.sys.dispose();

    // Fire DoT can finish an enemy.
    const dotH = makeHarness();
    const weak = dotH.sys.spawnEnemy('drone', { x: 0, y: 0, z: -12 });
    dotH.sys.takeDamage(weak.id, 23, { element: 'fire' }); // 28.75 immediate -> 1.25 hp, burn finishes it
    dotH.run(4, { x: 0, y: 0, z: 25 }, 1 / 30);
    expect(dotH.sys.getSnapshots().find((s) => s.id === weak.id)?.alive ?? false).toBe(false);
    expect(dotH.events.some((e) => e.type === 'enemy:defeated' && e.id === weak.id)).toBe(true);
    dotH.sys.dispose();

    // Ice: slows chase movement compared to an un-chilled twin.
    const plainH = makeHarness();
    const icedH = makeHarness();
    const plain = plainH.sys.spawnEnemy('goon', { x: 0, y: 0, z: -10 });
    const iced = icedH.sys.spawnEnemy('goon', { x: 0, y: 0, z: -10 });
    const playerNear = { x: 0, y: 0, z: 20 };
    const iceRes = icedH.sys.takeDamage(iced.id, 1, { element: 'ice' });
    expect(iceRes!.damage).toBe(1);
    plainH.run(1.8, playerNear);
    icedH.run(1.8, playerNear);
    const plainMoved = Math.abs(plainH.sys.getSnapshots().find((s) => s.id === plain.id)!.position.z - -10);
    const icedMoved = Math.abs(icedH.sys.getSnapshots().find((s) => s.id === iced.id)!.position.z - -10);
    expect(plainMoved).toBeGreaterThan(2);
    expect(icedMoved).toBeGreaterThan(0.3);
    expect(icedMoved).toBeLessThan(plainMoved * 0.7);
    plainH.sys.dispose();
    icedH.sys.dispose();

    // Shock: +15% and chains 50% raw to the nearest neighbour, no further chain.
    const shockH = makeHarness();
    const a = shockH.sys.spawnEnemy('goon', { x: 0, y: 0, z: -10 });
    const b = shockH.sys.spawnEnemy('goon', { x: 2, y: 0, z: -10 });
    const c = shockH.sys.spawnEnemy('heavy_mech', { x: -2, y: 0, z: -10 });
    const shockRes = shockH.sys.takeDamage(a.id, 20, { element: 'shock' });
    expect(shockRes!.damage).toBeCloseTo(23, 6);
    const bHp = shockH.sys.getSnapshots().find((s) => s.id === b.id)!.health;
    const cHp = shockH.sys.getSnapshots().find((s) => s.id === c.id)!.health;
    expect(bHp).toBeLessThan(40);
    expect(cHp).toBeLessThan(190);
    expect(bHp).toBeLessThan(40); // chain hit
    expect(cHp).toBeCloseTo(190 - 20 * 0.5 * 1.15, 4);
    expect(shockH.sys.getSnapshots().find((s) => s.id === a.id)!.state).toBe('stagger');
    shockH.sys.dispose();

    // Gravity: stagger interrupts a telegraphed attack and prevents its damage.
    const gravH = makeHarness();
    const attacker = gravH.sys.spawnEnemy('goon', { x: 0, y: 0, z: 2.2 });
    let startedTelegraph = false;
    for (let i = 0; i < 4 * 60 && !startedTelegraph; i++) {
      gravH.step(DT);
      const st = gravH.sys.getSnapshots().find((s) => s.id === attacker.id)!.state;
      if (st === 'telegraph') startedTelegraph = true;
    }
    expect(startedTelegraph).toBe(true);
    const gRes = gravH.sys.takeDamage(attacker.id, 3, { element: 'gravity' });
    expect(gRes!.killed).toBe(false);
    let s = gravH.sys.getSnapshots().find((x) => x.id === attacker.id)!;
    expect(s.state).toBe('stagger');
    expect(s.telegraph).toBe(0);
    // During the stagger no damage lands; the interrupted attack was cancelled.
    const damageCountBefore = gravH.damage.length;
    for (let i = 0; i < 30; i++) gravH.step(DT);
    expect(gravH.damage.length).toBe(damageCountBefore);
    gravH.sys.dispose();

    // Quantum: bonus damage vs bosses, smaller bonus vs regular enemies; crit doubles.
    const qH = makeHarness();
    const reg = qH.sys.spawnEnemy('heavy_mech', { x: 10, y: 0, z: 0 });
    const qReg = qH.sys.takeDamage(reg.id, 10, { element: 'quantum' });
    expect(qReg!.damage).toBeCloseTo(12, 6);
    const boss = qH.sys.spawnBoss('forklift-king', makeArena())!;
    const qBoss = qH.sys.takeDamage(boss.id, 10, { element: 'quantum' });
    expect(qBoss!.damage).toBeCloseTo(15, 6);
    const crit = qH.sys.takeDamage(reg.id, 10, { crit: true });
    expect(crit!.damage).toBeCloseTo(20, 6);
    qH.sys.dispose();
  });

  it('kill emits enemy:defeated with rewards, plays a death state, then removes the actor after ~0.75s', () => {
    const h = makeHarness();
    const scene = new THREE.Scene();
    h.sys.dispose();
    const h2 = makeHarness({ scene });
    const g1 = h2.sys.spawnEnemy('goon', { x: -1, y: 0, z: -5 });
    const g2 = h2.sys.spawnEnemy('goon', { x: 1, y: 0, z: -5 });
    const guard = h2.sys.spawnEnemy('robot_guard', { x: 10, y: 0, z: -5 });

    // damageInRadius hits everyone inside and returns total HP damage dealt.
    const areaTotal = h2.sys.damageInRadius({ x: 0, y: 0.9, z: -5.5 }, 3, 30);
    expect(areaTotal).toBeCloseTo(60, 6);
    const aliveHp = new Map(h2.sys.getSnapshots().map((s) => [s.id, s.health]));
    expect(aliveHp.get(g1.id)).toBeCloseTo(10, 6);
    expect(aliveHp.get(g2.id)).toBeCloseTo(10, 6);
    expect(aliveHp.get(guard.id)).toBe(80);
    // Falloff halves damage at the rim; excludeIds skips the named actor.
    const rim = h2.sys.damageInRadius({ x: 10, y: 1, z: -8 }, 3, 20, { falloff: true, excludeIds: [g1.id, g2.id] });
    expect(rim).toBeCloseTo(10, 5); // guard is at 3m rim → 50%
    expect(h2.sys.damageInRadius({ x: 0, y: 0, z: 0 }, 0, 50)).toBe(0);
    expect(h2.sys.damageInRadius({ x: 99, y: 0, z: 99 }, 3, 50)).toBe(0);

    const childrenBeforeDeath = h2.sys.group.children.length;
    const kill = h2.sys.takeDamage(g1.id, 50);
    expect(kill).not.toBeNull();
    expect(kill!.killed).toBe(true);
    expect(kill!.damage).toBe(50);
    expect(kill!.position).toEqual({ x: expect.any(Number), y: 0, z: expect.any(Number) });
    // Mitigated damage is reported (uncapped overkill on a 10 hp target).
    expect(kill!.damage).toBe(50);
    const g1Snap = h2.sys.getSnapshots().find((s) => s.id === g1.id)!;
    expect(g1Snap.alive).toBe(false);
    expect(g1Snap.state).toBe('dead');
    expect(g1Snap.health).toBe(0);
    expect(h2.sys.takeDamage(g1.id, 10)).toBeNull(); // corpses cannot be hit again

    const defeatEvents = h2.events.filter((e): e is Extract<EnemySystemEvent, { type: 'enemy:defeated' }> => e.type === 'enemy:defeated');
    expect(defeatEvents).toHaveLength(1);
    expect(defeatEvents[0].id).toBe(g1.id);
    expect(defeatEvents[0].archetypeId).toBe('goon');
    expect(defeatEvents[0].boss).toBe(false);
    expect(defeatEvents[0].bossId).toBeUndefined();
    expect(defeatEvents[0].score).toBe(ENEMY_BY_ID['goon'].score);
    expect(defeatEvents[0].styleReward).toBe(ENEMY_BY_ID['goon'].styleReward);
    expect(defeatEvents[0].position).toEqual(kill!.position);
    expect(h2.sys.getAliveCount()).toBe(2);
    expect(h2.sys.getBossHud()).toBeNull();

    // Defeat animation window: still present in the group, then removed after ~0.75s.
    h2.run(0.4, { x: 0, y: 0, z: 25 });
    expect(h2.sys.getSnapshots().find((s) => s.id === g1.id)?.state).toBe('dead');
    expect(h2.sys.group.children.length).toBe(childrenBeforeDeath);
    h2.run(0.5, { x: 0, y: 0, z: 25 });
    expect(h2.sys.getSnapshots().find((s) => s.id === g1.id)).toBeUndefined();
    expect(h2.sys.group.children.length).toBeLessThan(childrenBeforeDeath);
    expect(h2.sys.getSnapshots()).toHaveLength(2);

    // Killing an invalid id returns null; zero / NaN damage is harmless.
    expect(h2.sys.takeDamage('missing', 10)).toBeNull();
    const zero = h2.sys.takeDamage(g2.id, 0);
    expect(zero).not.toBeNull();
    expect(zero!.damage).toBe(0);
    expect(zero!.killed).toBe(false);
    const nanRes = h2.sys.takeDamage(g2.id, Number.NaN);
    expect(nanRes).not.toBeNull();
    expect(nanRes!.damage).toBe(0);
    for (const snap of h2.sys.getSnapshots()) expectFiniteSnapshot(snap);
    h2.sys.dispose();
    h.sys.dispose();
  });
});

// ---------------------------------------------------------------------------
// Bosses in simulation
// ---------------------------------------------------------------------------

describe('EnemySystem — bosses', () => {
  it('transitions boss phases at thresholds, tracks HUD, enrages and emits boss defeat events', () => {
    const h = makeHarness({}, makeArena());
    const bossDef = BOSS_BY_ID['fun-police-commissioner'] as BossDefinition;
    const snap = h.sys.spawnBoss(bossDef.id, makeArena())!;
    expect(snap).not.toBeNull();
    expect(snap.health).toBe(bossDef.health);
    expect(snap.maxHealth).toBe(bossDef.health);
    expect(snap.bossId).toBe(bossDef.id);
    expect(snap.bossPhase).toBe(1);
    expectFiniteSnapshot(snap);

    const phaseEvents = () => h.events.filter((e): e is Extract<EnemySystemEvent, { type: 'boss:phaseChange' }> => e.type === 'boss:phaseChange' && e.id === snap.id);
    const t1 = bossDef.phases[1].healthThreshold * bossDef.health;
    const t2 = bossDef.phases[2].healthThreshold * bossDef.health;

    // Damage down to just above the phase-2 threshold: no transition yet.
    const toJustAbove = bossDef.health - (t1 + 5);
    const r1 = h.sys.takeDamage(snap.id, toJustAbove)!;
    expect(r1.killed).toBe(false);
    expect(r1.damage).toBeCloseTo(toJustAbove, 6);
    let cur = h.sys.getSnapshots().find((s) => s.id === snap.id)!;
    expect(cur.bossPhase).toBe(1);
    expect(cur.health).toBeCloseTo(t1 + 5, 6);
    expect(phaseEvents()).toHaveLength(0);
    expect(h.sys.getBossHud()!.phase).toBe(1);
    expect(h.sys.getBossHud()!.phaseName).toBe(bossDef.phases[0].name);

    // Cross threshold 2.
    const r2 = h.sys.takeDamage(snap.id, 10)!;
    expect(r2.killed).toBe(false);
    cur = h.sys.getSnapshots().find((s) => s.id === snap.id)!;
    expect(cur.bossPhase).toBe(2);
    expect(cur.state).not.toBe('dead');
    expect(phaseEvents()).toHaveLength(1);
    expect(phaseEvents()[0].phase).toBe(2);
    expect(phaseEvents()[0].phaseIndex).toBe(1);
    expect(phaseEvents()[0].bossId).toBe(bossDef.id);
    expect(phaseEvents()[0].phaseName).toBe(bossDef.phases[1].name);
    expect(phaseEvents()[0].health).toBeCloseTo(cur.health, 6);
    let hud = h.sys.getBossHud()!;
    expect(hud.phase).toBe(2);
    expect(hud.phaseName).toBe(bossDef.phases[1].name);
    expect(hud.health).toBeCloseTo(cur.health, 6);
    expect(hud.maxHealth).toBe(bossDef.health);

    // Cross threshold 3.
    const toJustAbove3 = cur.health - (t2 + 2);
    h.sys.takeDamage(snap.id, toJustAbove3);
    expect(phaseEvents()).toHaveLength(1);
    h.sys.takeDamage(snap.id, 5);
    cur = h.sys.getSnapshots().find((s) => s.id === snap.id)!;
    expect(cur.bossPhase).toBe(3);
    expect(phaseEvents()).toHaveLength(2);
    expect(phaseEvents()[1].phase).toBe(3);
    expect(phaseEvents()[1].phaseName).toBe(bossDef.phases[2].name);
    hud = h.sys.getBossHud()!;
    expect(hud.phase).toBe(3);
    expect(hud.phaseName).toBe(bossDef.phases[2].name);

    // Enrage visible on the model: glow emissive rises, then a big hit defeats the boss.
    const childrenBefore = h.sys.group.children.length;
    const lethal = h.sys.takeDamage(snap.id, cur.health + 500)!;
    expect(lethal.killed).toBe(true);
    expect(lethal.damage).toBeGreaterThan(cur.health);
    expect(h.sys.getBossHud()).toBeNull();
    expect(h.sys.getAliveCount()).toBe(0);
    cur = h.sys.getSnapshots().find((s) => s.id === snap.id)!;
    expect(cur.alive).toBe(false);
    expect(cur.state).toBe('dead');
    expect(cur.health).toBe(0);

    const defeats = h.events.filter((e): e is Extract<EnemySystemEvent, { type: 'enemy:defeated' }> => e.type === 'enemy:defeated');
    expect(defeats).toHaveLength(1);
    expect(defeats[0].boss).toBe(true);
    expect(defeats[0].bossId).toBe(bossDef.id);
    expect(defeats[0].archetypeId).toBe('boss');
    expect(defeats[0].score).toBe(bossDef.score);
    expect(defeats[0].styleReward).toBe(bossDef.styleReward);
    expect(defeats[0].score).toBeGreaterThan(1000);

    const bossDefeats = h.events.filter((e): e is Extract<EnemySystemEvent, { type: 'boss:defeated' }> => e.type === 'boss:defeated');
    expect(bossDefeats).toHaveLength(1);
    expect(bossDefeats[0].bossId).toBe(bossDef.id);
    expect(bossDefeats[0].id).toBe(snap.id);
    expect(bossDefeats[0].score).toBe(bossDef.score);
    expect(bossDefeats[0].styleReward).toBe(bossDef.styleReward);
    // Defeat events come after any phase events.
    const lastPhaseIdx = h.events.map((e) => e.type).lastIndexOf('boss:phaseChange');
    const bossDefeatIdx = h.events.map((e) => e.type).lastIndexOf('boss:defeated');
    expect(bossDefeatIdx).toBeGreaterThan(lastPhaseIdx);

    // Boss death has a long stylised animation window, then cleans up.
    expect(h.sys.takeDamage(snap.id, 10)).toBeNull();
    h.run(0.6, { x: 0, y: 0, z: 20 });
    expect(h.sys.getSnapshots().find((s) => s.id === snap.id)?.state).toBe('dead');
    expect(h.sys.group.children.length).toBe(childrenBefore);
    h.run(1.0, { x: 0, y: 0, z: 20 });
    expect(h.sys.getSnapshots()).toHaveLength(0);
    expect(h.sys.group.children.length).toBe(2);
    h.sys.dispose();
  });

  it('spawns all five bosses with distinct models, telegraphed attack patterns and player damage', () => {
    const arena = makeArena();
    const modelSignatures: string[] = [];
    for (const bossDef of BOSS_DEFINITIONS) {
      const scene = new THREE.Scene();
      const h = makeHarness({ scene, quality: 'high' }, arena);
      const snap = h.sys.spawnBoss(bossDef.id, arena);
      expect(snap, bossDef.id).not.toBeNull();
      expect(snap!.bossId).toBe(bossDef.id);
      expect(snap!.name).toBe(bossDef.name);
      expect(snap!.health).toBe(bossDef.health);
      expect(snap!.bossPhase).toBe(1);
      expectFiniteSnapshot(snap!);

      // Distinct procedural model: collect mesh count + local layout signature.
      const actorRoot = h.sys.group.children.find(
        (c) => c.name !== 'enemy-projectiles' && c.name !== 'enemy-ground-telegraphs' && c.name !== 'actor-telegraph-ring',
      )!;
      expect(actorRoot).toBeDefined();
      const meshes = countActorMeshes(h.sys);
      expect(meshes, `${bossDef.id} model meshes`).toBeGreaterThanOrEqual(18);
      const signature = meshes + ':' + actorRoot.children.length;
      modelSignatures.push(signature);

      // Simulate up to 12s against a stationary player at the arena centre.
      let attacks = 0;
      for (let i = 0; i < 12 * 60; i++) {
        h.step(DT);
        if (i % 60 === 0) {
          for (const s of h.sys.getSnapshots()) expectFiniteSnapshot(s);
        }
      }
      const bossEvents = h.events.filter((e) => e.id === snap!.id);
      const telegraphs = bossEvents.filter((e): e is Extract<EnemySystemEvent, { type: 'enemy:telegraph' }> => e.type === 'enemy:telegraph');
      const attackEvents = bossEvents.filter((e): e is Extract<EnemySystemEvent, { type: 'enemy:attack' }> => e.type === 'enemy:attack');
      attacks = attackEvents.length;
      const hits = h.damage.filter((d) => d.sourceId === snap!.id);
      expect(telegraphs.length, `${bossDef.id} never telegraphed`).toBeGreaterThanOrEqual(2);
      expect(attacks, `${bossDef.id} never attacked`).toBeGreaterThanOrEqual(2);
      expect(hits.length, `${bossDef.id} never damaged the player`).toBeGreaterThanOrEqual(1);
      for (const t of telegraphs) {
        expect(t.boss).toBe(true);
        expect(t.duration).toBeGreaterThan(0.3);
        expect(bossDef.attacks).toContain(t.attack);
      }
      // Every attack event follows a telegraph and uses a real kit name.
      const firstAttackIdx = h.events.findIndex((e) => e.type === 'enemy:attack' && e.id === snap!.id);
      const firstTeleIdx = h.events.findIndex((e) => e.type === 'enemy:telegraph' && e.id === snap!.id);
      expect(firstTeleIdx).toBeGreaterThanOrEqual(0);
      expect(firstAttackIdx).toBeGreaterThan(firstTeleIdx);
      for (const a of attackEvents) expect(bossDef.attacks).toContain(a.attack);
      // Boss stays inside the arena and alive (we never damaged it).
      const finalSnap = h.sys.getSnapshots().find((s) => s.id === snap!.id)!;
      expect(finalSnap.alive).toBe(true);
      expect(finalSnap.health).toBe(bossDef.health);
      expect(dist2D(finalSnap.position, arena.center)).toBeLessThanOrEqual(arena.radius);
      // Enrage visuals + HUD remain readable.
      const hud = h.sys.getBossHud()!;
      expect(hud.id).toBe(bossDef.id);
      expect(hud.health).toBe(bossDef.health);
      h.sys.dispose();
    }
    expect(modelSignatures.length).toBe(5);
    // Not all five models share the same silhouette signature.
    expect(new Set(modelSignatures).size).toBeGreaterThanOrEqual(2);
  });

  it('Senator Podium Shield absorbs damage, tracks shield points, and summons lobbyist drones', () => {
    const arena = makeArena();
    const h = makeHarness({}, arena);
    const bossDef = BOSS_BY_ID['senator-no-fun'] as BossDefinition;
    const snap = h.sys.spawnBoss(bossDef.id, arena)!;

    // Wait until the boss actually raises Podium Shield.
    const gotShield = h.runUntil(
      () => h.events.some((e) => e.type === 'enemy:attack' && e.id === snap.id && e.attack === 'Podium Shield'),
      20,
    );
    expect(gotShield).toBe(true);
    let cur = h.sys.getSnapshots().find((s) => s.id === snap.id)!;
    expect(cur.shield).toBeGreaterThan(0);
    const shieldBefore = cur.shield!;
    const healthBefore = cur.health;

    const absorbedHit = h.sys.takeDamage(snap.id, 20, { fromPosition: { x: 0, y: 1, z: 10 } })!;
    expect(absorbedHit.killed).toBe(false);
    expect(absorbedHit.damage).toBe(0); // fully absorbed by the energy shield
    expect(absorbedHit.absorbed).toBeCloseTo(20, 6);
    cur = h.sys.getSnapshots().find((s) => s.id === snap.id)!;
    expect(cur.shield).toBeCloseTo(shieldBefore - 20, 6);
    expect(cur.health).toBeCloseTo(healthBefore, 6);
    expect(h.sys.getBossHud()!.health).toBeCloseTo(healthBefore, 6);

    // Overwhelming damage depletes the shield and then hurts the hull.
    const big = h.sys.takeDamage(snap.id, shieldBefore + 100, { element: 'fire' })!;
    // fire: 1.25×(shieldBefore+100); absorb remaining shield, remainder hits health.
    const total = (shieldBefore + 100) * 1.25;
    expect(big.absorbed).toBeCloseTo(shieldBefore - 20, 5);
    cur = h.sys.getSnapshots().find((s) => s.id === snap.id)!;
    expect(cur.shield ?? 0).toBe(0);
    expect(cur.health).toBeCloseTo(healthBefore - (total - (shieldBefore - 20)), 4);
    h.sys.dispose();

    // Lobbyist Drones summon: enter phase 2 (<=64% hp) and wait until drones are spawned.
    const h2 = makeHarness({}, arena);
    const boss2 = h2.sys.spawnBoss(bossDef.id, arena)!;
    const p2Threshold = bossDef.phases[1].healthThreshold * bossDef.health;
    h2.sys.takeDamage(boss2.id, bossDef.health - (p2Threshold - 10));
    expect(h2.sys.getSnapshots().find((s) => s.id === boss2.id)!.bossPhase).toBe(2);
    const beforeCount = h2.sys.getAliveCount();
    const gotDrones = h2.runUntil(
      () => h2.events.some((e) => e.type === 'enemy:attack' && e.id === boss2.id && e.attack === 'Lobbyist Drones') && h2.sys.getAliveCount() > beforeCount,
      25,
    );
    expect(gotDrones).toBe(true);
    const drones = h2.sys.getSnapshots().filter((s) => s.archetypeId === 'drone');
    expect(drones.length).toBeGreaterThanOrEqual(1);
    for (const d of drones) {
      expect(d.alive).toBe(true);
      expect(d.maxHealth).toBe(26);
      expect(d.isBoss).toBe(false);
      expect(d.state).not.toBe('dead');
    }
    // Summons are spatially close to the boss.
    const bossPos = h2.sys.getSnapshots().find((s) => s.id === boss2.id)!.position;
    for (const d of drones) expect(dist2D(d.position, bossPos)).toBeLessThan(12);
    h2.sys.dispose();
  });

  it('Supreme Director Null cycles orbs, platform shockwave and clone drones across enraged phases', () => {
    const arena = makeArena();
    const h = makeHarness({}, arena);
    const bossDef = BOSS_BY_ID['supreme-director-null'] as BossDefinition;
    const snap = h.sys.spawnBoss(bossDef.id, arena)!;
    const attackNames = new Set<string>();
    let sawOrbs = false;
    let sawPlatformStrike = false;
    let sawClonesTelegraph = false;
    let aliveClonesSeen = 0;

    for (let i = 0; i < 26 * 60; i++) {
      // Keep the player moving in a small circle so ring orbs and strikes stay dynamic.
      const t = i * DT;
      h.step(DT, { x: Math.sin(t * 0.9) * 3, y: 0, z: Math.cos(t * 0.9) * 3 });
      const snaps = h.sys.getSnapshots();
      const cur = snaps.find((s) => s.id === snap.id)!;
      expectFiniteSnapshot(cur);
      if (h.sys.getProjectiles().length > 0) sawOrbs = true;
      // Force phase 2 at 5s (40% damage -> 60% health <= 62% threshold) and
      // phase 3 at 8s (another 30% of max -> 30% health <= 30% threshold).
      if (i === 5 * 60) h.sys.takeDamage(snap.id, bossDef.health * 0.4);
      if (i === 8 * 60) h.sys.takeDamage(snap.id, bossDef.health * 0.3);
      aliveClonesSeen = Math.max(aliveClonesSeen, snaps.filter((s) => s.archetypeId === 'drone' && s.alive).length);
      for (const s of snaps) expectFiniteSnapshot(s);
    }
    for (const e of h.events) {
      if (e.type === 'enemy:telegraph' && e.id === snap.id) {
        attackNames.add(e.attack);
        if (e.attack === 'Platform Shockwave') sawPlatformStrike = true;
        if (e.attack === 'Phase Clone Drones') sawClonesTelegraph = true;
      }
    }
    expect(sawOrbs).toBe(true);
    expect(sawPlatformStrike).toBe(true);
    expect(sawClonesTelegraph).toBe(true);
    expect(attackNames.has('Null Orb Barrage')).toBe(true);
    expect(attackNames.has('Platform Shockwave')).toBe(true);
    expect(attackNames.has('Phase Clone Drones')).toBe(true);
    expect(aliveClonesSeen).toBeGreaterThanOrEqual(1);
    const cur = h.sys.getSnapshots().find((s) => s.id === snap.id)!;
    expect(cur.bossPhase).toBe(3);
    expectFiniteSnapshot(cur);
    // The platform shockwave is a real telegraphed hazard: it lands damage on the arena floor.
    expect(h.damage.filter((d) => d.sourceId === snap.id).length).toBeGreaterThanOrEqual(1);
    h.sys.dispose();
  });
});

// ---------------------------------------------------------------------------
// Determinism, robustness, quality, time scaling
// ---------------------------------------------------------------------------

describe('EnemySystem — determinism, time scaling and robustness', () => {
  function runScenario(): { snapshots: EnemySnapshot[]; events: string; damage: DamageRecord[]; projectiles: number } {
    const arena = makeArena({ radius: 26 });
    const h = makeHarness({ quality: 'high' }, arena);
    const wave: WaveDef = {
      id: 'det-wave',
      label: 'Determinism',
      entries: [
        { archetypeId: 'goon', count: 2 },
        { archetypeId: 'enforcer', count: 1 },
        { archetypeId: 'robot_guard', count: 1 },
        { archetypeId: 'drone', count: 2 },
        { archetypeId: 'shield_robot', count: 1 },
        { archetypeId: 'heavy_mech', count: 1 },
        { archetypeId: 'rival_skater', count: 1 },
        { archetypeId: 'jetpack', count: 1 },
        { archetypeId: 'rollerblade', count: 1 },
        { archetypeId: 'elite_agent', count: 1 },
      ],
    };
    h.sys.spawnWave(wave, arena);
    h.sys.spawnBoss('fun-police-commissioner', arena);
    for (let i = 0; i < 7 * 60; i++) {
      const t = i * DT;
      const player = { x: Math.sin(t * 0.8) * 5, y: 0, z: Math.cos(t * 0.6) * 5 };
      h.step(DT, player);
    }
    return {
      snapshots: h.sys.getSnapshots(),
      events: JSON.stringify(h.events) + '|' + JSON.stringify(h.damage),
      damage: h.damage,
      projectiles: h.sys.getProjectiles().length,
    };
  }

  it('is deterministic across identical runs (state, events, damage timing)', () => {
    const a = runScenario();
    const b = runScenario();
    expect(a.events).toBe(b.events);
    expect(JSON.stringify(a.snapshots)).toBe(JSON.stringify(b.snapshots));
    expect(a.projectiles).toBe(b.projectiles);
    expect(a.damage.length).toBeGreaterThan(0);
    expect(a.snapshots.length).toBeGreaterThan(0);
    for (const snap of a.snapshots) expectFiniteSnapshot(snap);
  });

  it('scales with timeScale, ignores invalid dt, keeps bullet-time damage un-gated and stays finite', () => {
    // timeScale 0 freezes simulation; negative dt is ignored; NaN player input is sanitised.
    const arena = makeArena();
    const h = makeHarness({}, arena);
    const snap = h.sys.spawnEnemy('goon', { x: 0, y: 0, z: 4 });
    h.run(0.6);
    const before = JSON.stringify(h.sys.getSnapshots());
    h.step(DT, { x: 0, y: 0, z: 0 }, { timeScale: 0 });
    h.step(-1, { x: 0, y: 0, z: 0 });
    h.step(0, { x: 0, y: 0, z: 0 });
    expect(JSON.stringify(h.sys.getSnapshots())).toBe(before);

    // Invalid dt does not poison state.
    h.step(Number.NaN, { x: 0, y: 0, z: 0 });
    h.step(DT, { x: Number.NaN, y: 0, z: Number.NaN });
    for (const s of h.sys.getSnapshots()) expectFiniteSnapshot(s);
    expectFiniteSnapshot(h.sys.getSnapshots().find((s) => s.id === snap.id)!);

    // bulletTime flag never suppresses damage — the host Game owns invincibility.
    h.sys.clear();
    const goon = h.sys.spawnEnemy('goon', { x: 0, y: 0, z: 2.4 });
    let bulletDamage = 0;
    for (let i = 0; i < 5 * 60 && bulletDamage === 0; i++) {
      h.step(DT, { x: 0, y: 0, z: 0 }, { bulletTime: true });
      bulletDamage = h.damage.filter((d) => d.sourceId === goon.id).length;
    }
    expect(bulletDamage).toBeGreaterThan(0);

    // timeScale > 1 accelerates simulation consistently.
    const fast = makeHarness({}, arena);
    const slow = makeHarness({}, arena);
    fast.sys.spawnEnemy('goon', { x: 0, y: 0, z: 10 });
    slow.sys.spawnEnemy('goon', { x: 0, y: 0, z: 10 });
    const far = { x: 0, y: 0, z: 20 };
    for (let i = 0; i < 30; i++) {
      fast.step(DT, far, { timeScale: 2 });
      slow.step(DT, far, { timeScale: 1 });
    }
    const fastZ = fast.sys.getSnapshots()[0].position.z;
    const slowZ = slow.sys.getSnapshots()[0].position.z;
    expect(Math.abs(fastZ - 10)).toBeGreaterThan(Math.abs(slowZ - 10) * 1.5);
    expect(Number.isFinite(fastZ)).toBe(true);
    fast.sys.dispose();
    slow.sys.dispose();
    h.sys.dispose();
  });

  it('setQuality updates shadow casting and remaining finite under long chaotic play', () => {
    const arena = makeArena({ radius: 24, floorY: 1.25 });
    const h = makeHarness({ quality: 'low' }, arena);
    const wave: WaveDef = {
      id: 'chaos',
      label: 'Chaos',
      entries: [
        { archetypeId: 'goon', count: 2 },
        { archetypeId: 'rollerblade', count: 2 },
        { archetypeId: 'jetpack', count: 1 },
        { archetypeId: 'heavy_mech', count: 1 },
        { archetypeId: 'elite_agent', count: 1 },
      ],
    };
    const ids = h.sys.spawnWave(wave, arena);
    const boss = h.sys.spawnBoss('admiral-buzzkill', arena)!;
    expect(ids).toHaveLength(7);

    let castShadows = 0;
    h.sys.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && mesh.castShadow) castShadows++;
    });
    expect(castShadows).toBe(0); // low quality
    h.sys.setQuality('ultra');
    expect(h.sys.getQuality()).toBe('ultra');
    let castShadowsUltra = 0;
    h.sys.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && mesh.castShadow) castShadowsUltra++;
    });
    expect(castShadowsUltra).toBeGreaterThan(20);
    h.sys.setQuality('garbage' as EnemySystemQuality);
    expect(h.sys.getQuality()).toBe('high');

    const elements: ElementId[] = ['none', 'fire', 'ice', 'shock', 'toxic', 'gravity', 'time', 'quantum', 'freedom'];
    for (let i = 0; i < 12 * 60; i++) {
      const t = i * DT;
      const player = { x: Math.sin(t * 1.3) * 9, y: arena.floorY, z: Math.cos(t * 0.9) * 9 };
      const extra = i % 180 === 0 ? { timeScale: 2 } : i % 240 === 0 ? { bulletTime: true } : undefined;
      h.step(DT, player, extra);
      if (i % 20 === 0) {
        const snaps = h.sys.getSnapshots();
        for (const s of snaps) {
          expectFiniteSnapshot(s);
          expect(dist2D(s.position, arena.center)).toBeLessThanOrEqual(arena.radius + 1e-6);
          if (s.archetypeId === 'drone' || s.archetypeId === 'jetpack') {
            expect(s.position.y).toBeGreaterThan(arena.floorY + 2.5);
          } else {
            expect(s.position.y).toBeCloseTo(arena.floorY, 6);
          }
        }
        for (const p of h.sys.getProjectiles()) {
          expect(Number.isFinite(p.position.x + p.position.y + p.position.z)).toBe(true);
          expect(Number.isFinite(p.velocity.x + p.velocity.y + p.velocity.z)).toBe(true);
        }
      }
      if (i % 45 === 0) {
        // Pepper random living actors with alternating elements.
        const snaps = h.sys.getSnapshots().filter((s) => s.alive);
        if (snaps.length > 0) {
          const target = snaps[i % snaps.length];
          const el = elements[i % elements.length];
          if (i % 400 === 0) {
            h.sys.damageInRadius({ x: player.x, y: arena.floorY + 0.8, z: player.z }, 5, 18, { element: el });
          } else {
            h.sys.takeDamage(target.id, 14, {
              element: el,
              crit: i % 3 === 0,
              fromPosition: { x: player.x, y: player.y + 1, z: player.z },
            });
          }
        }
      }
    }
    // Boss should have progressed/been defeated without leaving NaN or invalid snapshots behind.
    const bossSnap = h.sys.getSnapshots().find((s) => s.id === boss.id);
    if (bossSnap) expectFiniteSnapshot(bossSnap);
    else expect(h.events.some((e) => e.type === 'boss:defeated' && e.bossId === 'admiral-buzzkill')).toBe(true);
    for (const s of h.sys.getSnapshots()) expectFiniteSnapshot(s);
    for (const p of h.sys.getProjectiles()) {
      expect(Number.isFinite(p.position.x + p.position.y + p.position.z)).toBe(true);
    }
    // Every event payload is finite too.
    for (const e of h.events) {
      if ('position' in e) {
        expect(Number.isFinite(e.position.x + e.position.y + e.position.z)).toBe(true);
      }
      if (e.type === 'enemy:attack' || e.type === 'enemy:telegraph' || e.type === 'boss:phaseChange' || e.type === 'boss:defeated' || e.type === 'enemy:defeated') {
        expect(Number.isFinite(h.damage.length)).toBe(true);
      }
      if (e.type === 'enemy:defeated' || e.type === 'boss:defeated') {
        expect(e.score).toBeGreaterThan(0);
        expect(e.styleReward).toBeGreaterThan(0);
      }
    }
    // No scene-graph transform has leaked NaN/Infinity.
    h.sys.group.traverse((obj) => {
      for (const n of [...obj.position.toArray(), ...obj.rotation.toArray().slice(0, 3), ...obj.scale.toArray()] as number[]) {
        if (typeof n === 'number') expect(Number.isFinite(n)).toBe(true);
      }
    });
    h.sys.dispose();
    expect(h.sys.group.children.length).toBe(0);
  });

  it('spawnEnemy("boss") routes to a boss actor and respects healthOverride/scale options', () => {
    const arena = makeArena();
    const h = makeHarness({}, arena);
    const snap = h.sys.spawnEnemy('boss', { x: 0, y: 0, z: -5 }, { bossId: 'admiral-buzzkill', healthOverride: 500, scale: 1 });
    expect(snap.isBoss).toBe(true);
    expect(snap.bossId).toBe('admiral-buzzkill');
    expect(snap.maxHealth).toBe(500);
    expect(snap.health).toBe(500);
    expect(h.sys.getBossHud()!.id).toBe('admiral-buzzkill');
    // Unknown bossId on the 'boss' archetype falls back to the first boss instead of crashing.
    const fallback = h.sys.spawnEnemy('boss', { x: 3, y: 0, z: -5 }, { bossId: 'mystery' });
    expect(fallback.isBoss).toBe(true);
    expect(fallback.bossId).toBe('fun-police-commissioner');
    // Regular health override + scale.
    const scaled = h.sys.spawnEnemy('goon', { x: -3, y: 0, z: -5 }, { healthOverride: 12, scale: 1.5 });
    expect(scaled.maxHealth).toBe(12);
    expect(scaled.health).toBe(12);
    expect(scaled.position.y).toBe(arena.floorY);
    expect(h.sys.takeDamage(scaled.id, 12)!.killed).toBe(true);
    // Unknown archetype id falls back safely to the default goon.
    const unknown = h.sys.spawnEnemy('mystery_unit' as EnemyArchetypeId, { x: 4, y: 0, z: -4 });
    expect(unknown.alive).toBe(true);
    expect(unknown.archetypeId).toBe('goon');
    h.sys.dispose();
  });
});
