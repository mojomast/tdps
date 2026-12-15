import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  MATERIAL_KEYS,
  PALETTE,
  PERF_DEFAULTS,
  PerformanceMonitor,
  QUALITY_LEVELS,
  QUALITY_PRESETS,
  applyQualityToRenderer,
  disposeMaterials,
  getQualityPreset,
  makeTextTexture,
  materials,
  type MaterialKey,
  type PerfSnapshot,
  type RendererInfoLike,
} from '../src/rendering';
import type { QualityLevel } from '../src/contracts';

/** Keys fixed by docs/CONTRACTS.md "World rendering & materials". */
const CONTRACT_KEYS: readonly MaterialKey[] = [
  'concrete', 'concreteLight', 'concreteDark', 'polishedConcrete',
  'asphalt', 'asphaltCracked',
  'brick', 'brickWarm',
  'marble', 'marbleDark',
  'wood', 'woodDark', 'plywood',
  'steel', 'steelDark', 'brushedSteel', 'rust', 'paintedMetal',
  'gripTape', 'rubber', 'glass', 'tile', 'dirt', 'water', 'coping',
  'white', 'cream', 'red', 'orange', 'teal', 'blue', 'yellow', 'pink', 'purple', 'green', 'black', 'gold',
  'cardboard', 'neonPink', 'neonCyan',
  'sand', 'terracotta', 'palmLeaf', 'bark',
  'graffitiA', 'graffitiB', 'graffitiC', 'mural',
];

interface FakeRenderer {
  pixelRatio: number;
  setPixelRatio(ratio: number): void;
  shadowMap: { enabled: boolean; type: THREE.ShadowMapType; needsUpdate: boolean };
}

function makeFakeRenderer(): FakeRenderer {
  return {
    pixelRatio: 0,
    setPixelRatio(ratio: number) {
      this.pixelRatio = ratio;
    },
    shadowMap: { enabled: true, type: THREE.BasicShadowMap, needsUpdate: false },
  };
}

interface FakeInfoSource extends RendererInfoLike {
  info: {
    render: { calls: number; triangles: number; points: number; lines: number };
    memory: { textures: number; geometries: number };
    programs: unknown[];
  };
}

function makeFakeInfoSource(): FakeInfoSource {
  return {
    info: {
      render: { calls: 321, triangles: 123456, points: 40, lines: 12 },
      memory: { textures: 48, geometries: 77 },
      programs: new Array<unknown>(9).fill(null),
    },
  };
}

describe('Materials (node-safe fallback)', () => {
  it('exports exactly the contract keys as valid THREE materials without a DOM', () => {
    expect(typeof document).toBe('undefined');
    expect([...MATERIAL_KEYS]).toEqual(CONTRACT_KEYS);
    expect(MATERIAL_KEYS.length).toBe(48);
    expect(Object.keys(materials).sort()).toEqual([...CONTRACT_KEYS].sort());
    for (const key of CONTRACT_KEYS) {
      const mat = materials[key];
      expect(mat, `materials.${key}`).toBeInstanceOf(THREE.Material);
      expect(mat, `materials.${key}`).toBeInstanceOf(THREE.MeshStandardMaterial);
    }
  });

  it('gives special surfaces sensible fallback parameters', () => {
    const glass = materials.glass as THREE.MeshStandardMaterial;
    expect(glass.transparent).toBe(true);
    expect(glass.opacity).toBeLessThan(1);
    expect(glass.depthWrite).toBe(false);

    const water = materials.water as THREE.MeshStandardMaterial;
    expect(water.transparent).toBe(true);
    expect(water.roughness).toBeLessThan(0.2);

    const leaf = materials.palmLeaf as THREE.MeshStandardMaterial;
    expect(leaf.side).toBe(THREE.DoubleSide);

    const neon = materials.neonPink as THREE.MeshStandardMaterial;
    expect(neon.emissiveIntensity).toBeGreaterThan(1);

    const steel = materials.brushedSteel as THREE.MeshStandardMaterial;
    expect(steel.metalness).toBeGreaterThan(0.8);
  });

  it('exposes a documented palette including required contract keys', () => {
    const required = ['sun', 'skyTop', 'skyHorizon', 'fog', 'warm', 'cool', 'asphalt'] as const;
    for (const key of required) {
      expect(PALETTE[key], `PALETTE.${key}`).toMatch(/^#[0-9a-f]{6}$/i);
    }
    // Core art-direction anchors from GAME_DESIGN.md.
    expect(PALETTE.sun.toLowerCase()).toBe('#ffd2a1');
    expect(PALETTE.skyTop.toLowerCase()).toBe('#2e667c');
    expect(PALETTE.skyHorizon.toLowerCase()).toBe('#ffcf9e');
    for (const [name, value] of Object.entries(PALETTE)) {
      expect(value, `PALETTE.${name}`).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('makeTextTexture throws a clear error when called without a DOM', () => {
    expect(() => makeTextTexture(() => undefined, 64, 64)).toThrow(/DOM/);
  });

  it('disposeMaterials is idempotent and leaves the registry typed', () => {
    expect(() => disposeMaterials()).not.toThrow();
    expect(() => disposeMaterials()).not.toThrow();
    expect(materials.concrete).toBeInstanceOf(THREE.Material);
  });
});

describe('Quality presets', () => {
  it('defines low, medium, high, ultra in order', () => {
    expect([...QUALITY_LEVELS]).toEqual(['low', 'medium', 'high', 'ultra']);
    expect(Object.keys(QUALITY_PRESETS).sort()).toEqual(['high', 'low', 'medium', 'ultra']);
  });

  it('satisfies performance-budget constraints for every preset', () => {
    for (const level of QUALITY_LEVELS) {
      const p = QUALITY_PRESETS[level];
      expect(typeof p.shadows).toBe('boolean');
      expect(typeof p.msaa).toBe('boolean');
      expect(Number.isInteger(p.shadowMapSize)).toBe(true);
      // power of two
      expect(p.shadowMapSize & (p.shadowMapSize - 1)).toBe(0);
      expect(p.shadowMapSize).toBeGreaterThanOrEqual(512);
      expect(p.shadowMapSize).toBeLessThanOrEqual(4096);
      expect(p.shadowDistance).toBeGreaterThan(0);
      expect(p.pixelRatioCap).toBeGreaterThanOrEqual(1);
      expect(p.pixelRatioCap).toBeLessThanOrEqual(2);
      expect(p.particleScale).toBeGreaterThan(0);
      expect(p.particles).toBe(p.particleScale);
      expect(p.antialias).toBe(p.msaa);
      expect(p.fogFar).toBeGreaterThan(p.fogNear);
      expect(p.fogFar).toBeGreaterThanOrEqual(300);
      expect(p.cloudLayers).toBeGreaterThanOrEqual(1);
    }
    // Architecture budgets: medium 1024, high <= 2048; low turns shadows off.
    expect(QUALITY_PRESETS.low.shadows).toBe(false);
    expect(QUALITY_PRESETS.medium.shadows).toBe(true);
    expect(QUALITY_PRESETS.medium.shadowMapSize).toBe(1024);
    expect(QUALITY_PRESETS.high.shadowMapSize).toBeLessThanOrEqual(2048);
    expect(QUALITY_PRESETS.high.shadowMapSize).toBe(2048);
    expect(QUALITY_PRESETS.ultra.shadows).toBe(true);
  });

  it('increases capabilities monotonically from low to ultra', () => {
    for (let i = 1; i < QUALITY_LEVELS.length; i++) {
      const prev = QUALITY_PRESETS[QUALITY_LEVELS[i - 1]];
      const cur = QUALITY_PRESETS[QUALITY_LEVELS[i]];
      expect(cur.pixelRatioCap).toBeGreaterThanOrEqual(prev.pixelRatioCap);
      expect(cur.shadowMapSize).toBeGreaterThan(prev.shadowMapSize);
      expect(cur.shadowDistance).toBeGreaterThan(prev.shadowDistance);
      expect(cur.particleScale).toBeGreaterThanOrEqual(prev.particleScale);
    }
  });

  it('getQualityPreset falls back to high for unknown input', () => {
    expect(getQualityPreset('ultra')).toBe(QUALITY_PRESETS.ultra);
    expect(getQualityPreset('bogus')).toBe(QUALITY_PRESETS.high);
    expect(getQualityPreset(null)).toBe(QUALITY_PRESETS.high);
    expect(getQualityPreset(undefined)).toBe(QUALITY_PRESETS.high);
  });

  it('applyQualityToRenderer sets pixel ratio cap and shadow flags', () => {
    const fake = makeFakeRenderer();
    const renderer = fake as unknown as THREE.WebGLRenderer;

    const low = applyQualityToRenderer(renderer, 'low');
    expect(low).toBe(QUALITY_PRESETS.low);
    // Node has no window.devicePixelRatio, so the cap resolves to 1.
    expect(fake.pixelRatio).toBe(1);
    expect(fake.shadowMap.enabled).toBe(false);
    expect(fake.shadowMap.type).toBe(THREE.PCFShadowMap);
    expect(fake.shadowMap.needsUpdate).toBe(true);

    applyQualityToRenderer(renderer, 'ultra');
    expect(fake.pixelRatio).toBe(1);
    expect(fake.shadowMap.enabled).toBe(true);

    (QUALITY_LEVELS as readonly QualityLevel[]).forEach((q) => {
      applyQualityToRenderer(renderer, q);
      expect(fake.shadowMap.enabled).toBe(QUALITY_PRESETS[q].shadows);
      expect(fake.pixelRatio).toBeLessThanOrEqual(QUALITY_PRESETS[q].pixelRatioCap);
    });
  });
});

describe('PerformanceMonitor', () => {
  it('converges to the exact frame rate for a constant dt', () => {
    const source = makeFakeInfoSource();
    const mon = new PerformanceMonitor(source);
    const dt = 1 / 60;
    for (let i = 0; i < 180; i++) mon.update(dt);
    const snap = mon.getSnapshot();
    expect(snap.frameCount).toBe(180);
    expect(snap.time).toBeCloseTo(3, 8);
    expect(snap.fps).toBeCloseTo(60, 6);
    expect(snap.frameMs).toBeCloseTo(1000 / 60, 6);
    expect(snap.lastFrameMs).toBeCloseTo(1000 / 60, 8);
    expect(snap.longFrames).toBe(0);
    expect(snap.worstFrameMs).toBeCloseTo(1000 / 60, 8);
    expect(snap.longFrameThresholdMs).toBeCloseTo(PERF_DEFAULTS.longFrameMs, 8);
  });

  it('reads renderer counters live in the snapshot', () => {
    const source = makeFakeInfoSource();
    const mon = new PerformanceMonitor(source);
    mon.update(1 / 60);
    let snap = mon.getSnapshot();
    expect(snap.drawCalls).toBe(321);
    expect(snap.triangles).toBe(123456);
    expect(snap.points).toBe(40);
    expect(snap.lines).toBe(12);
    expect(snap.textures).toBe(48);
    expect(snap.geometries).toBe(77);
    expect(snap.programs).toBe(9);
    expect(snap.heapUsedMB === null || typeof snap.heapUsedMB === 'number').toBe(true);
    expect(snap.heapLimitMB === null || typeof snap.heapLimitMB === 'number').toBe(true);

    source.info.render.calls = 500;
    source.info.render.triangles = 900000;
    source.info.memory.textures = 60;
    snap = mon.getSnapshot();
    expect(snap.drawCalls).toBe(500);
    expect(snap.triangles).toBe(900000);
    expect(snap.textures).toBe(60);
  });

  it('applies documented EMA math when frame time changes', () => {
    const mon = new PerformanceMonitor(makeFakeInfoSource(), { smoothingTau: 0.3 });
    const first = 1 / 30;
    const second = 1 / 60;
    mon.update(first);
    expect(mon.getSnapshot().fps).toBeCloseTo(30, 8);
    mon.update(second);
    const expectedEma = first + (second - first) * (1 - Math.exp(-second / 0.3));
    const snap = mon.getSnapshot();
    expect(snap.fps).toBeCloseTo(1 / expectedEma, 8);
    expect(snap.frameMs).toBeCloseTo(expectedEma * 1000, 8);
    expect(snap.frameMs).toBeLessThan(1000 / 30);
    expect(snap.frameMs).toBeGreaterThan(1000 / 60);
  });

  it('counts long frames, tracks the worst frame and ignores invalid dt', () => {
    const mon = new PerformanceMonitor(makeFakeInfoSource());
    mon.update(0.05); // 50ms > 33.37ms
    mon.update(1 / 60);
    mon.update(0.02);
    mon.update(0.04); // 40ms > 33.37ms
    mon.update(0);
    mon.update(-1);
    mon.update(Number.NaN);
    mon.update(Number.POSITIVE_INFINITY);
    const snap = mon.getSnapshot();
    expect(snap.frameCount).toBe(4);
    expect(snap.longFrames).toBe(2);
    expect(snap.worstFrameMs).toBeCloseTo(50, 6);
    expect(snap.lastFrameMs).toBeCloseTo(40, 6);
    expect(snap.time).toBeCloseTo(0.05 + 1 / 60 + 0.02 + 0.04, 8);
  });

  it('supports custom thresholds and clamps pathological stalls', () => {
    const mon = new PerformanceMonitor(makeFakeInfoSource(), { longFrameMs: 20, smoothingTau: 0.5 });
    mon.update(5); // clamped to 0.5s
    const snap = mon.getSnapshot();
    expect(snap.lastFrameMs).toBe(500);
    expect(snap.time).toBe(0.5);
    expect(snap.longFrames).toBe(1);
    expect(snap.longFrameThresholdMs).toBe(20);
  });

  it('reset clears timing metrics and getSnapshot returns defensive copies', () => {
    const source = makeFakeInfoSource();
    const mon = new PerformanceMonitor(source);
    mon.update(0.05);
    const snap = mon.getSnapshot();
    snap.drawCalls = -1;
    snap.fps = -1;
    const again: PerfSnapshot = mon.getSnapshot();
    expect(again.drawCalls).toBe(321);
    expect(again.fps).toBeGreaterThan(0);

    mon.reset();
    const clean = mon.getSnapshot();
    expect(clean.frameCount).toBe(0);
    expect(clean.longFrames).toBe(0);
    expect(clean.time).toBe(0);
    expect(clean.fps).toBe(0);
    expect(clean.frameMs).toBe(0);
    expect(clean.worstFrameMs).toBe(0);
    // Renderer counters remain live after reset.
    expect(clean.drawCalls).toBe(321);
  });

  it('tolerates missing optional renderer info fields', () => {
    const sparse: RendererInfoLike = {
      info: {
        render: { calls: 5, triangles: 10 },
        memory: { textures: 1, geometries: 2 },
        programs: null,
      },
    };
    const mon = new PerformanceMonitor(sparse);
    mon.update(1 / 60);
    const snap = mon.getSnapshot();
    expect(snap.points).toBe(0);
    expect(snap.lines).toBe(0);
    expect(snap.programs).toBe(0);
  });
});
