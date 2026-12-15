import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  emptyInputSnapshot,
  type ActionName,
  type GameEvent,
  type InputSnapshot,
  type SpawnPose,
} from '../src/contracts';
import { PHYSICS } from '../src/config/tuning';
import { EventBus } from '../src/core/EventBus';
import { RapierPhysics } from '../src/physics/RapierPhysics';
import { SkateController } from '../src/movement';
import { buildWorld, type WorldRuntime } from '../src/world/World';

/**
 * QA performance micro-benchmarks (Node / Vitest, no DOM).
 *
 * Exercises the real assembled world + Rapier static collision + SkateController
 * at the fixed 120 Hz timestep and records per-step wall times for idle,
 * pushing/carving, air tricks and a busy worst-case input mix. Budgets are
 * deliberately generous so they catch order-of-magnitude regressions and
 * accidental per-step allocations/queries without being flaky on shared CI.
 *
 * Note: replay-buffer / snapshot memory footprint is not measured here because
 * the replay buffer is owned privately by Game/ReplaySystem and is not exposed
 * through the controller or world APIs.
 */

const FIXED_DT = PHYSICS.fixedDt; // 1/120 s
const FIXED_HZ = Math.round(1 / FIXED_DT);

// Generous regression budgets (milliseconds per fixed 120 Hz step, Node / desktop CPU).
const BUDGETS = {
  typicalAvgMsPerStep: 0.5, // idle + pushing/carving + air tricks average
  worstP95MsPerStep: 1.5, // worst-case p95
  worldBuildMs: 3000,
  physicsInitMs: 5000, // cold init includes Rapier WASM instantiation
  addCollidersMs: 1500,
  firstQueryMs: 1500, // includes one-time Rapier query-pipeline (QBVH) build
};

interface StepPlan {
  held?: Partial<Record<ActionName, boolean>>;
  pressed?: ActionName[];
  steer?: number;
  pushAxis?: number;
  brakeAxis?: number;
  /** When true the runner calls `controller.reset(spawn)` before this step (teleport-like). */
  reset?: boolean;
}

interface ScenarioStats {
  name: string;
  steps: number;
  simulatedSeconds: number;
  totalMs: number;
  avgMs: number;
  medianMs: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  resetMsTotal: number;
  events: Record<string, number>;
  final: {
    mode: string;
    position: { x: number; y: number; z: number };
    speed: number;
    distance: number;
    maxSpeed: number;
    modesSeen: Record<string, number>;
  };
}

interface Rig {
  physics: RapierPhysics;
  events: EventBus;
  controller: SkateController;
  spawn: SpawnPose;
  tick: number;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function makeInput(plan: StepPlan, tick: number, time: number): InputSnapshot {
  const snap = emptyInputSnapshot(tick, time);
  const actions = snap.actions as Record<ActionName, boolean>;
  if (plan.held) {
    for (const key of Object.keys(plan.held) as ActionName[]) {
      if (plan.held[key]) actions[key] = true;
    }
  }
  const pressed = snap.pressed as Set<ActionName>;
  if (plan.pressed) for (const action of plan.pressed) pressed.add(action);
  snap.steer = plan.steer ?? 0;
  snap.pushAxis = plan.pushAxis ?? 0;
  snap.brakeAxis = plan.brakeAxis ?? 0;
  return snap;
}

function runScenario(
  rig: Rig,
  name: string,
  seconds: number,
  planFor: (step: number, tick: number, time: number) => StepPlan,
): ScenarioStats {
  const steps = Math.round(seconds * FIXED_HZ);
  const samples = new Array<number>(steps);
  const modesSeen: Record<string, number> = {};
  let resetMsTotal = 0;
  let maxSpeed = 0;

  activeEventSink.counts = {};
  rig.controller.reset(rig.spawn, { emit: false });
  const startTick = rig.tick;

  for (let i = 0; i < steps; i++) {
    const tick = startTick + i;
    const time = tick * FIXED_DT;
    const plan = planFor(i, tick, time);
    if (plan.reset) {
      const r0 = performance.now();
      rig.controller.reset(rig.spawn, { emit: false });
      resetMsTotal += performance.now() - r0;
    }
    const input = makeInput(plan, tick, time);
    const t0 = performance.now();
    rig.controller.step(FIXED_DT, input, { tick, time });
    samples[i] = performance.now() - t0;
    const state = rig.controller.getState();
    modesSeen[state.mode] = (modesSeen[state.mode] ?? 0) + 1;
    if (state.speed > maxSpeed && Number.isFinite(state.speed)) maxSpeed = state.speed;
  }
  rig.tick = startTick + steps;

  // Events are counted via the onAny subscription set up in beforeAll.
  const events: Record<string, number> = { ...activeEventSink.counts };

  const sorted = [...samples].sort((a, b) => a - b);
  const totalMs = samples.reduce((a, b) => a + b, 0);
  const state = rig.controller.getState();
  return {
    name,
    steps,
    simulatedSeconds: round3(steps * FIXED_DT),
    totalMs: round2(totalMs),
    avgMs: round3(totalMs / steps),
    medianMs: round3(percentile(sorted, 50)),
    p95Ms: round3(percentile(sorted, 95)),
    p99Ms: round3(percentile(sorted, 99)),
    maxMs: round3(sorted[sorted.length - 1] ?? 0),
    resetMsTotal: round2(resetMsTotal),
    events,
    final: {
      mode: state.mode,
      position: { x: round2(state.position.x), y: round2(state.position.y), z: round2(state.position.z) },
      speed: round2(state.speed),
      distance: round2(state.distance),
      maxSpeed: round2(maxSpeed),
      modesSeen,
    },
  };
}

/** Shared sink the onAny subscription writes into; only the "events" field is used. */
const activeEventSink: { counts: Record<string, number> } = { counts: {} };

let world: WorldRuntime;
let rig: Rig;
let worldBuildMsCold = 0;
let worldBuildMsWarm = 0;
let physicsCold = { initMs: 0, addCollidersMs: 0, firstQueryMs: 0, colliders: 0 };
let physicsWarm = { initMs: 0, addCollidersMs: 0, firstQueryMs: 0, colliders: 0 };
const scenarioResults: Record<string, ScenarioStats> = {};

const SCENARIO_IDLE: (step: number) => StepPlan = () => ({});
const SCENARIO_PUSH_CARVE: (step: number) => StepPlan = (step) => {
  const t = step * FIXED_DT;
  // First 1.2 s push straight to build speed, then carve in a ±0.65 sine wave.
  const steer = step < Math.round(1.2 * FIXED_HZ) ? 0 : 0.65 * Math.sin(t * ((Math.PI * 2) / 2.6));
  return { held: { push: true }, pushAxis: 1, steer };
};
const AIR_CYCLE_SECONDS = 4.8;
const AIR_CYCLE_STEPS = Math.round(AIR_CYCLE_SECONDS * FIXED_HZ);
const SCENARIO_AIR_TRICKS: (step: number) => StepPlan = (step) => {
  const j = step % AIR_CYCLE_STEPS;
  const tl = j * FIXED_DT;
  const cycle = Math.floor(step / AIR_CYCLE_STEPS);
  const trick: ActionName = (['kickflip', 'heelflip', 'shoveit', 'kickflip'] as ActionName[])[cycle % 4];
  if (j === 0) return { reset: true };
  const held: Partial<Record<ActionName, boolean>> = {};
  const pressed: ActionName[] = [];
  const pushEnd = Math.round(2.2 * FIXED_HZ);
  const jumpStart = pushEnd;
  const jumpRelease = Math.round(2.65 * FIXED_HZ);
  const grabStart = Math.round(2.9 * FIXED_HZ);
  const grabEnd = Math.round(3.1 * FIXED_HZ);
  if (j < jumpStart) {
    held.push = true;
    return { held, pushAxis: 1 };
  }
  if (j >= jumpStart && j < jumpRelease) {
    held.jump = true;
    if (j === jumpStart) pressed.push('jump');
    return { held, pressed };
  }
  if (j === jumpRelease + 2) pressed.push(trick);
  if (j >= grabStart && j < grabEnd) {
    held.grab = true;
    if (j === grabStart) pressed.push('grab');
  }
  return { held, pressed };
};
const WORST_CYCLE_SECONDS = 1.7;
const WORST_CYCLE_STEPS = Math.round(WORST_CYCLE_SECONDS * FIXED_HZ);
const SCENARIO_WORST_CASE: (step: number) => StepPlan = (step) => {
  const j = step % WORST_CYCLE_STEPS;
  const cycle = Math.floor(step / WORST_CYCLE_STEPS);
  const t = step * FIXED_DT;
  const held: Partial<Record<ActionName, boolean>> = { push: true };
  const pressed: ActionName[] = [];
  // Agitated carving, powerslide for 2.2 s out of every 9 s.
  const steer = 0.9 * Math.sin(t * 3.8 + 0.4 * (cycle % 3));
  if (t % 9 < 2.2) {
    held.powerslide = true;
    if (Math.abs((t % 9) - FIXED_DT) < 1e-9) pressed.push('powerslide');
  }
  // Jump every 1.7 s: charge 0.30 s, release, flip + grab + spin + grind probe.
  const jumpSteps = Math.round(0.3 * FIXED_HZ);
  if (j < jumpSteps) {
    held.jump = true;
    if (j === 0) pressed.push('jump');
  } else {
    if (j === jumpSteps + 2) {
      const trick: ActionName = (['kickflip', 'heelflip', 'shoveit'] as ActionName[])[cycle % 3];
      pressed.push(trick);
      // Rapid extra inputs to simulate mashing: second trick + grind probe + manual.
      if (cycle % 2 === 0) pressed.push('shoveit');
      if (cycle % 3 === 0) pressed.push('grind');
    }
    if (j >= jumpSteps + 12 && j < jumpSteps + 34) {
      held.grab = true;
    }
    if (cycle % 2 === 0 && j >= jumpSteps + 20 && j < jumpSteps + 46) {
      held.rotateLeft = true;
    }
    if (cycle % 3 === 1 && j >= WORST_CYCLE_STEPS - 30) {
      held.manual = true;
      if (j === WORST_CYCLE_STEPS - 30) pressed.push('manual');
    }
    if (j === WORST_CYCLE_STEPS - 24) pressed.push(cycle % 2 === 0 ? 'kickflip' : 'shoveit');
  }
  return { held, pressed, steer, pushAxis: 1 };
};

describe('QA performance micro-benchmarks (assembled world, Node)', () => {
  beforeAll(async () => {
    // World build (cold + warm).
    let t0 = performance.now();
    world = buildWorld();
    worldBuildMsCold = performance.now() - t0;
    t0 = performance.now();
    const second = buildWorld();
    worldBuildMsWarm = performance.now() - t0;
    // Drop the second world immediately; only timings are needed.
    second.root.clear();

    // Physics cold: first RapierPhysics in this worker includes WASM instantiation.
    const cold = new RapierPhysics();
    t0 = performance.now();
    await cold.init();
    physicsCold.initMs = performance.now() - t0;
    t0 = performance.now();
    cold.addColliders(world.colliders);
    physicsCold.addCollidersMs = performance.now() - t0;
    physicsCold.colliders = world.colliders.length;
    // First query triggers Rapier's one-time query-pipeline sync (world.step).
    t0 = performance.now();
    cold.raycast({ x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }, 20);
    physicsCold.firstQueryMs = performance.now() - t0;
    cold.dispose();

    // Physics warm: second instance in the same process (WASM already loaded).
    const warm = new RapierPhysics();
    t0 = performance.now();
    await warm.init();
    physicsWarm.initMs = performance.now() - t0;
    t0 = performance.now();
    warm.addColliders(world.colliders);
    physicsWarm.addCollidersMs = performance.now() - t0;
    physicsWarm.colliders = world.colliders.length;
    t0 = performance.now();
    warm.raycast({ x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }, 20);
    physicsWarm.firstQueryMs = performance.now() - t0;
    warm.dispose();

    // Live rig used for every scenario.
    const physics = new RapierPhysics();
    await physics.init();
    physics.addColliders(world.colliders);
    // Sync the query pipeline once before timing any scenario.
    physics.raycast({ x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }, 20);

    const events = new EventBus();
    events.onAny((event: GameEvent) => {
      const key = event.type;
      activeEventSink.counts[key] = (activeEventSink.counts[key] ?? 0) + 1;
    });
    const controller = new SkateController({ physics, events });
    controller.setGrinds(world.grinds);
    rig = { physics, events, controller, spawn: world.mainSpawn, tick: 0 };

    // JIT / branch warm-up (not recorded): 3 s of push/carve, then reset.
    activeEventSink.counts = {};
    const warmSteps = 360;
    for (let i = 0; i < warmSteps; i++) {
      rig.controller.step(FIXED_DT, makeInput(SCENARIO_PUSH_CARVE(i), i, i * FIXED_DT), { tick: i, time: i * FIXED_DT });
    }
    activeEventSink.counts = {};
    rig.tick = warmSteps;
  }, 60_000);

  afterAll(() => {
    rig?.physics.dispose();
  });

  it('builds the world and registers physics colliders within generous boot budgets', () => {
    expect(world.districts.size).toBe(5);
    expect(world.colliders.length).toBeGreaterThan(500);
    expect(world.grinds.length).toBeGreaterThan(80);

    expect(worldBuildMsCold).toBeLessThan(BUDGETS.worldBuildMs);
    expect(worldBuildMsWarm).toBeLessThan(BUDGETS.worldBuildMs);
    expect(physicsCold.initMs).toBeLessThan(BUDGETS.physicsInitMs);
    expect(physicsCold.addCollidersMs).toBeLessThan(BUDGETS.addCollidersMs);
    expect(physicsCold.firstQueryMs).toBeLessThan(BUDGETS.firstQueryMs);
    expect(physicsWarm.addCollidersMs).toBeLessThan(BUDGETS.addCollidersMs);
    expect(physicsWarm.firstQueryMs).toBeLessThan(BUDGETS.firstQueryMs);
    console.log(
      `[qa-performance] boot: world build cold=${round2(worldBuildMsCold)}ms warm=${round2(worldBuildMsWarm)}ms | ` +
        `physics cold init=${round2(physicsCold.initMs)}ms addColliders=${round2(physicsCold.addCollidersMs)}ms firstQuery=${round2(physicsCold.firstQueryMs)}ms | ` +
        `warm init=${round2(physicsWarm.initMs)}ms addColliders=${round2(physicsWarm.addCollidersMs)}ms firstQuery=${round2(physicsWarm.firstQueryMs)}ms | ` +
        `${world.colliders.length} colliders, ${world.grinds.length} grinds`,
    );
  });

  it('idle: stays parked with cheap per-step cost (10 s simulated)', () => {
    const res = runScenario(rig, 'idle', 10, SCENARIO_IDLE);
    scenarioResults.idle = res;
    expect(res.final.modesSeen.ground).toBe(res.steps);
    expect(res.final.speed).toBeLessThan(0.05);
    // Idle ground queries dominate; typical budget is intentionally generous.
    expect(res.avgMs).toBeLessThan(BUDGETS.typicalAvgMsPerStep);
    expect(res.p95Ms).toBeLessThan(BUDGETS.worstP95MsPerStep);
  });

  it('pushing/carving: builds speed and travels with typical per-step cost (20 s simulated)', () => {
    const res = runScenario(rig, 'push-carve', 20, SCENARIO_PUSH_CARVE);
    scenarioResults.pushCarve = res;
    expect(res.final.distance).toBeGreaterThan(20);
    expect(res.final.maxSpeed).toBeGreaterThan(4);
    expect(res.avgMs).toBeLessThan(BUDGETS.typicalAvgMsPerStep);
    expect(res.p95Ms).toBeLessThan(BUDGETS.worstP95MsPerStep);
  });

  it('air tricks: ollies, flips, grabs and lands cleanly with typical per-step cost (20 s simulated)', () => {
    const res = runScenario(rig, 'air-tricks', 20, SCENARIO_AIR_TRICKS);
    scenarioResults.airTricks = res;
    const trickCompletions = res.events['trick:completed'] ?? 0;
    const landings = res.events['player:land'] ?? 0;
    expect(trickCompletions).toBeGreaterThan(0);
    expect(landings).toBeGreaterThan(0);
    expect(res.final.modesSeen.air ?? 0).toBeGreaterThan(0);
    expect(res.avgMs).toBeLessThan(BUDGETS.typicalAvgMsPerStep);
    expect(res.p95Ms).toBeLessThan(BUDGETS.worstP95MsPerStep);
  });

  it('worst-case busy combo input stays within the p95 budget (30 s simulated)', () => {
    const res = runScenario(rig, 'worst-case', 30, SCENARIO_WORST_CASE);
    scenarioResults.worstCase = res;
    // Sanity: the busy scenario must actually stress several simulation paths.
    const eventTypes = Object.keys(res.events).filter((k) => (res.events[k] ?? 0) > 0);
    expect(eventTypes.length).toBeGreaterThanOrEqual(3);
    expect(res.final.modesSeen.air ?? 0).toBeGreaterThan(0);
    expect(res.p95Ms).toBeLessThan(BUDGETS.worstP95MsPerStep);
    expect(Number.isFinite(res.avgMs + res.p95Ms + res.maxMs)).toBe(true);
  });

  it('writes the CPU benchmark report to test-results/perf/cpu-bench.json', () => {
    const report = {
      generatedAt: new Date().toISOString(),
      node: process.version,
      platform: `${process.platform} ${process.arch}`,
      budget: BUDGETS,
      world: {
        buildColdMs: round2(worldBuildMsCold),
        buildWarmMs: round2(worldBuildMsWarm),
        colliders: world.colliders.length,
        grinds: world.grinds.length,
        districts: world.districts.size,
        spawns: world.spawns.length,
        obstacles: world.obstacles.length,
        landmarks: world.landmarks.length,
      },
      physics: {
        fixedStepHz: FIXED_HZ,
        cold: {
          initMs: round2(physicsCold.initMs),
          addCollidersMs: round2(physicsCold.addCollidersMs),
          firstQueryMs: round2(physicsCold.firstQueryMs),
          note: 'includes one-time Rapier WASM instantiation',
        },
        warm: {
          initMs: round2(physicsWarm.initMs),
          addCollidersMs: round2(physicsWarm.addCollidersMs),
          firstQueryMs: round2(physicsWarm.firstQueryMs),
          note: 'second instance in same process; firstQuery includes one-time query-pipeline (QBVH) sync',
        },
      },
      scenarios: scenarioResults,
      notes: [
        'Per-step timing covers SkateController.step() only (input snapshot construction and resets are outside the timed region).',
        'Replay-buffer / snapshot memory footprint is not measured (owned privately by Game/ReplaySystem, not exposed to Node tests).',
      ],
    };
    const outDir = path.join(process.cwd(), 'test-results', 'perf');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'cpu-bench.json'), JSON.stringify(report, null, 2), 'utf8');

    const rows = Object.values(scenarioResults).map(
      (r) =>
        `${r.name.padEnd(11)} avg=${r.avgMs.toFixed(3)}ms median=${r.medianMs.toFixed(3)}ms p95=${r.p95Ms.toFixed(3)}ms p99=${r.p99Ms.toFixed(3)}ms max=${r.maxMs.toFixed(3)}ms ` +
        `modes=${JSON.stringify(r.final.modesSeen)} events=${JSON.stringify(r.events)}`,
    );
    console.log(`[qa-performance] controller step timings (${FIXED_HZ} Hz, ${rig.controller.getState().mode}):\n  ${rows.join('\n  ')}`);

    for (const res of Object.values(scenarioResults)) {
      expect(res.avgMs).toBeLessThan(BUDGETS.typicalAvgMsPerStep);
      expect(res.p95Ms).toBeLessThan(BUDGETS.worstP95MsPerStep);
    }
  });
});
