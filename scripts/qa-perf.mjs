#!/usr/bin/env node
/**
 * GRIPTAPE — browser performance & stability QA harness.
 *
 * Boots the built game in system Chrome (Playwright, SwiftShader-friendly flags),
 * samples rAF frame-time distributions and renderer/scene counters across the
 * title, every district spawn, VFX activity (cruise / air tricks / grind),
 * menus, quality presets, resolution scaling and a multi-cycle stability soak
 * (districts, challenges, replay, settings toggles). Writes raw results to
 * `test-results/perf/perf-results.json` and reference screenshots to
 * `test-results/perf/`.
 *
 * Usage:
 *   node scripts/qa-perf.mjs [url]
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:4173 node scripts/qa-perf.mjs
 *
 * Optional env overrides (milliseconds unless noted):
 *   QA_TITLE_MS, QA_DISTRICT_MS, QA_ACTIVITY_MS, QA_MENU_MS, QA_QUALITY_MS,
 *   QA_RESOLUTION_MS, QA_SOAK_SECONDS
 *
 * NOTE: the actual WebGL renderer is captured in `environment.gpu` (headless
 * Chrome may use an ANGLE hardware backend such as Intel UHD via D3D11, or the
 * CPU SwiftShader rasteriser when no GPU is available / `QA_ANGLE=swiftshader`
 * is set). Either way absolute FPS from headless runs is NOT representative of
 * mainstream GPU hardware; numbers are most useful for relative comparisons
 * (scenes, quality presets, resolution scaling) and catching regressions/leaks.
 */
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'test-results', 'perf');
const OUT_JSON = path.join(OUT_DIR, 'perf-results.json');

const positionalUrl = process.argv.slice(2).find((a) => !a.startsWith('--'));
const BASE_URL = (positionalUrl || process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:4173').replace(/\/+$/, '');
const numEnv = (key, fallback) => {
  const v = Number(process.env[key]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};
const SAMPLE = {
  titleMs: numEnv('QA_TITLE_MS', 4000),
  districtMs: numEnv('QA_DISTRICT_MS', 4000),
  activityMs: numEnv('QA_ACTIVITY_MS', 4000),
  menuMs: numEnv('QA_MENU_MS', 2500),
  qualityMs: numEnv('QA_QUALITY_MS', 3000),
  resolutionMs: numEnv('QA_RESOLUTION_MS', 2500),
  soakSeconds: numEnv('QA_SOAK_SECONDS', 50),
};

const DISTRICTS = ['plaza', 'park', 'industrial', 'downtown', 'waterfront'];
const QUALITY_LEVELS = ['low', 'medium', 'high', 'ultra'];
const VIEWPORT = { width: 1440, height: 900 };
const ANGLE_BACKEND = (process.env.QA_ANGLE || '').toLowerCase(); // e.g. QA_ANGLE=swiftshader to force software rendering
const LAUNCH_ARGS = [
  '--enable-webgl',
  '--ignore-gpu-blocklist',
  '--enable-unsafe-swiftshader',
  '--use-gl=angle',
  ...(ANGLE_BACKEND === 'swiftshader' ? ['--use-angle=swiftshader'] : []),
  '--autoplay-policy=no-user-gesture-required',
  '--enable-precise-memory-info',
  '--js-flags=--expose-gc',
];
const GRIND_TARGET_ID = 'plaza:plaza:rail:north-terrace';
const LONG_FRAME_MS = 1000 / 30;

const RUN_STARTED = Date.now();
const log = (msg) => {
  const t = ((Date.now() - RUN_STARTED) / 1000).toFixed(1).padStart(6, ' ');
  console.log(`[qa-perf +${t}s] ${msg}`);
};

// ---------------------------------------------------------------------------
// Small numeric helpers
// ---------------------------------------------------------------------------
const round1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const round2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
const round3 = (v) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);
const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function statsOf(values) {
  const clean = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (!clean.length) return null;
  const sorted = [...clean].sort((a, b) => a - b);
  return {
    min: round2(sorted[0]),
    median: round2(percentile(sorted, 50)),
    mean: round2(avg(clean)),
    max: round2(sorted[sorted.length - 1]),
  };
}

function countBy(values) {
  const out = {};
  for (const v of values) out[v] = (out[v] ?? 0) + 1;
  return out;
}

function linearSlope(points) {
  // points: [{ x, y }] → least-squares slope (y per x)
  const n = points.length;
  if (n < 2) return 0;
  const mx = avg(points.map((p) => p.x));
  const my = avg(points.map((p) => p.y));
  let num = 0;
  let den = 0;
  for (const p of points) {
    num += (p.x - mx) * (p.y - my);
    den += (p.x - mx) * (p.x - mx);
  }
  return den > 0 ? num / den : 0;
}

// ---------------------------------------------------------------------------
// Frame sample summarisation (raw arrays come from the in-page sampler)
// ---------------------------------------------------------------------------
function finalizeSample(raw) {
  const dts = (raw.dts ?? []).filter((v) => Number.isFinite(v) && v >= 0);
  const sorted = [...dts].sort((a, b) => a - b);
  const n = dts.length;
  const sum = dts.reduce((a, b) => a + b, 0);
  const wallMs = raw.wallMs ?? sum;
  const calls = raw.calls ?? [];
  const tris = raw.tris ?? [];
  const heaps = (raw.heaps ?? []).filter((v) => typeof v === 'number' && Number.isFinite(v));
  const modes = raw.modes ?? [];
  const speeds = (raw.speeds ?? []).filter((v) => Number.isFinite(v));
  const fx = raw.fxActiveCounts ?? [];
  return {
    frames: raw.frames ?? n,
    intervals: n,
    wallMs: round1(wallMs),
    fpsEstimated: wallMs > 0 ? round2((n / wallMs) * 1000) : 0,
    frameMs: {
      mean: round2(n ? sum / n : 0),
      median: round2(percentile(sorted, 50)),
      p95: round2(percentile(sorted, 95)),
      p99: round2(percentile(sorted, 99)),
      worst: round2(sorted[n - 1] ?? 0),
      min: round2(sorted[0] ?? 0),
    },
    longFrames: {
      thresholdMs: round2(LONG_FRAME_MS),
      gt33ms: dts.filter((v) => v > LONG_FRAME_MS).length,
      gt50ms: dts.filter((v) => v > 50).length,
      gt100ms: dts.filter((v) => v > 100).length,
      gt250ms: dts.filter((v) => v > 250).length,
    },
    stateFps: { before: round2(raw.before?.fps ?? 0), after: round2(raw.after?.fps ?? 0) },
    drawCalls: statsOf(calls),
    triangles: statsOf(tris),
    geometryCountAfter: raw.after?.geometries ?? null,
    textureCountAfter: raw.after?.textures ?? null,
    heapMB: heaps.length
      ? {
          start: round1(heaps[0]),
          end: round1(heaps[heaps.length - 1]),
          min: round1(Math.min(...heaps)),
          max: round1(Math.max(...heaps)),
          delta: round1(heaps[heaps.length - 1] - heaps[0]),
        }
      : null,
    fxActiveFramesPct: fx.length ? round1((fx.filter((v) => v > 0).length / fx.length) * 100) : 0,
    fxActiveAvg: fx.length ? round2(avg(fx)) : 0,
    fxNameFrames: raw.fxNameFrames ?? {},
    modeBreakdown: countBy(modes),
    speed: speeds.length ? { avg: round2(avg(speeds)), max: round2(Math.max(...speeds)) } : null,
    before: raw.before ?? null,
    after: raw.after ?? null,
    finalFx: raw.finalFx ?? [],
    extra: raw.extra ?? null,
    raw: {
      frameDtsMs: dts.map((v) => round1(v)),
    },
  };
}

// ---------------------------------------------------------------------------
// Playwright page helpers
// ---------------------------------------------------------------------------
async function waitFrames(page, n) {
  await page.evaluate(
    (count) =>
      new Promise((resolve) => {
        let left = count;
        const step = () => {
          left -= 1;
          if (left <= 0) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    n,
  );
}

async function settle(page, ms = 900, frames = 3) {
  await page.waitForTimeout(ms);
  await waitFrames(page, frames);
}

async function sampling(page, durationMs, warmupFrames = 2) {
  const raw = await page.evaluate(
    ({ durationMs: dur, warmupFrames: warmCount }) => window.__qa.sample(dur, warmCount),
    { durationMs, warmupFrames },
  );
  return finalizeSample(raw);
}

async function readQualityState(page) {
  return page.evaluate(() => {
    const scene = window.__GT_DEBUG__.scene;
    const sun = scene.getObjectByName('Sun');
    const canvas = document.getElementById('game-canvas');
    const s = window.__GRIPTAPE__.getState();
    const fx = scene.getObjectByName('effects');
    return {
      flow: s.flow,
      districtId: s.districtId,
      viewport: [window.innerWidth, window.innerHeight],
      devicePixelRatio: window.devicePixelRatio,
      canvasBuffer: [canvas.width, canvas.height],
      effectivePixelRatio: Math.round((canvas.width / Math.max(1, window.innerWidth)) * 1000) / 1000,
      sun: {
        castShadow: !!sun?.castShadow,
        mapSize: sun ? sun.shadow.mapSize.toArray() : null,
        shadowMapAllocated: !!sun?.shadow.map,
        shadowMapDims: sun?.shadow.map ? [sun.shadow.map.width, sun.shadow.map.height] : null,
        shadowCameraHalfExtent: sun ? sun.shadow.camera.right : null,
      },
      fog: scene.fog ? [scene.fog.near, scene.fog.far] : null,
      drawCalls: s.drawCalls,
      triangles: s.triangles,
      geometries: s.geometries,
      textures: s.textures,
      errors: s.errors,
      fxVisible: fx ? fx.children.filter((c) => c.visible).map((c) => c.name || c.type) : [],
    };
  });
}

async function collectStateErrors(page) {
  return page.evaluate(() => window.__GRIPTAPE__.getState().errors.slice());
}

async function readMem(page) {
  return page.evaluate(() => {
    const s = window.__GRIPTAPE__.getState();
    const mem = performance.memory || null;
    const r1 = (v) => Math.round(v * 10) / 10;
    return {
      flow: s.flow,
      districtId: s.districtId,
      drawCalls: s.drawCalls,
      triangles: s.triangles,
      geometries: s.geometries,
      textures: s.textures,
      heapUsedMB: mem ? r1(mem.usedJSHeapSize / 1048576) : null,
      heapTotalMB: mem ? r1(mem.totalJSHeapSize / 1048576) : null,
      heapLimitMB: mem ? r1(mem.jsHeapSizeLimit / 1048576) : null,
      errors: s.errors.length,
      gcAvailable: typeof window.gc === 'function',
    };
  });
}

async function forceGc(page) {
  await page.evaluate(() => {
    if (typeof window.gc === 'function') {
      window.gc();
      window.gc();
    }
  });
  await page.waitForTimeout(120);
}

async function screenshot(page, name) {
  await page.screenshot({ path: path.join(OUT_DIR, name) });
}

// ---------------------------------------------------------------------------
// In-page helper installation (summarize + rAF sampler + frame recorder)
// ---------------------------------------------------------------------------
async function installHelpers(page) {
  await page.evaluate(() => {
    const r1 = (v) => Math.round(v * 10) / 10;
    const r2 = (v) => Math.round(v * 100) / 100;
    const fxGroup = () => window.__GT_DEBUG__?.scene?.getObjectByName('effects') ?? null;
    // `fx-rings` is a container group that stays visible even when empty; only
    // count particle/ring pools that are actually toggled visible by activity.
    const fxActiveNames = () => {
      const g = fxGroup();
      return g ? g.children.filter((c) => c.visible && c.name !== 'fx-rings').map((c) => c.name || c.type) : [];
    };
    const summarize = (s) => {
      const p = s.player;
      const mem = performance.memory || null;
      return {
        flow: s.flow,
        mode: s.mode,
        screen: s.screen,
        districtId: s.districtId,
        fps: r2(s.fps),
        drawCalls: s.drawCalls,
        triangles: s.triangles,
        geometries: s.geometries,
        textures: s.textures,
        playerMode: p.mode,
        speed: r2(p.speed),
        grounded: !!p.grounded,
        position: [r2(p.position.x), r2(p.position.y), r2(p.position.z)],
        grindTargetId: p.grindTargetId ?? null,
        balance: r2(p.balance),
        totalScore: s.score?.totalScore ?? 0,
        tricksLanded: s.score?.tricksLanded ?? 0,
        bestCombo: s.score?.bestCombo ?? 0,
        hudTrick: s.hud?.currentTrick?.name ?? null,
        activeChallengeId: s.activeChallengeId ?? null,
        replayActive: !!s.replayActive,
        replayAvailable: !!s.replayAvailable,
        errors: s.errors.slice(),
        heapUsedMB: mem ? r1(mem.usedJSHeapSize / 1048576) : null,
        heapTotalMB: mem ? r1(mem.totalJSHeapSize / 1048576) : null,
      };
    };

    window.__qa = {
      summarize,
      fxActiveNames,
      /** Sample rAF intervals for `durationMs`, skipping `warmupFrames` intervals. */
      sample(durationMs, warmupFrames = 2) {
        const g = window.__GRIPTAPE__;
        return new Promise((resolve) => {
          const dts = [];
          const calls = [];
          const tris = [];
          const heaps = [];
          const fxActiveCounts = [];
          const fxNameFrames = {};
          const modes = [];
          const speeds = [];
          const before = summarize(g.getState());
          let warm = 0;
          let prev = null;
          let startTs = null;
          const tick = (ts) => {
            if (warm < warmupFrames) {
              warm += 1;
              prev = ts;
              requestAnimationFrame(tick);
              return;
            }
            const s = g.getState();
            if (prev !== null) {
              if (startTs === null) startTs = prev;
              dts.push(ts - prev);
              calls.push(s.drawCalls);
              tris.push(s.triangles);
              heaps.push(performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null);
              const activeFx = fxActiveNames();
              fxActiveCounts.push(activeFx.length);
              for (const n of activeFx) fxNameFrames[n] = (fxNameFrames[n] || 0) + 1;
              modes.push(s.player.mode);
              speeds.push(s.player.speed);
            }
            prev = ts;
            const last = summarize(s);
            if (startTs !== null && ts - startTs >= durationMs) {
              resolve({
                wallMs: ts - startTs,
                frames: dts.length,
                dts,
                calls,
                tris,
                heaps,
                fxActiveCounts,
                fxNameFrames,
                modes,
                speeds,
                before,
                after: last,
                finalFx: fxActiveNames(),
              });
            } else {
              requestAnimationFrame(tick);
            }
          };
          requestAnimationFrame(tick);
        });
      },
      startFrameRecorder() {
        const rec = { t0: performance.now(), items: [], marks: [] };
        window.__qa._rec = rec;
        let prev = null;
        const tick = (ts) => {
          if (window.__qa._rec !== rec) return;
          if (prev !== null) rec.items.push([Math.round(ts - rec.t0), Math.round((ts - prev) * 10) / 10]);
          prev = ts;
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      },
      mark(label) {
        const rec = window.__qa._rec;
        if (rec) rec.marks.push([Math.round(performance.now() - rec.t0), String(label)]);
      },
      stopFrameRecorder() {
        const rec = window.__qa._rec;
        window.__qa._rec = null;
        return rec ? { durationMs: Math.round(performance.now() - rec.t0), items: rec.items, marks: rec.marks } : null;
      },
    };
  });
}

// ---------------------------------------------------------------------------
// Scene graph inventory (counts objects / meshes / instancing / lights / textures)
// ---------------------------------------------------------------------------
async function collectSceneInventory(page) {
  const raw = await page.evaluate(() => {
    const scene = window.__GT_DEBUG__.scene;
    const triOf = (geo) => {
      if (!geo) return 0;
      const idx = geo.index;
      if (idx && typeof idx.count === 'number') return idx.count / 3;
      const pos = geo.attributes && geo.attributes.position;
      return pos && typeof pos.count === 'number' ? pos.count / 3 : 0;
    };
    const TEX_SLOTS = [
      'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'bumpMap', 'alphaMap', 'emissiveMap',
      'aoMap', 'lightMap', 'envMap', 'specularMap', 'displacementMap', 'clearcoatMap',
      'clearcoatNormalMap', 'clearcoatRoughnessMap', 'sheenColorMap',
    ];
    const allGeoms = new Map(); // uuid → { triangles, usage, sample }
    const allMats = new Map(); // uuid → material
    const texMap = new Map(); // uuid → { w, h, bytes, slots }

    const newStats = (name) => ({
      name,
      nodes: 0,
      meshes: 0,
      instancedMeshes: 0,
      instances: 0,
      points: 0,
      lines: 0,
      lights: 0,
      groups: 0,
      cameras: 0,
      shadowCasters: 0,
      shadowReceivers: 0,
      invisible: 0,
      materialSlots: 0,
      multiMaterialMeshes: 0,
      transparentMeshes: 0,
      doubleSidedMeshes: 0,
      triangles: 0,
      _geoms: new Set(),
      _mats: new Set(),
      _tex: new Set(),
      _lights: [],
    });

    const addObject = (st, o) => {
      st.nodes += 1;
      if (o.isLight) {
        st.lights += 1;
        st._lights.push({ name: o.name || o.type, type: o.type, castShadow: !!o.castShadow, intensity: o.intensity });
      }
      if (o.isGroup) st.groups += 1;
      if (o.isCamera) st.cameras += 1;
      if (o.visible === false) st.invisible += 1;
      if (o.isPoints) st.points += 1;
      if (o.isLine || o.isLineSegments || o.isLineLoop) st.lines += 1;
      const isInst = o.isInstancedMesh === true;
      const isMesh = o.isMesh === true;
      if (!isMesh && !isInst) return;
      if (isInst) {
        st.instancedMeshes += 1;
        st.instances += o.count || 0;
      } else {
        st.meshes += 1;
      }
      if (o.castShadow) st.shadowCasters += 1;
      if (o.receiveShadow) st.shadowReceivers += 1;
      const inst = isInst ? o.count || 0 : 1;
      const tri = triOf(o.geometry) * inst;
      st.triangles += tri;
      if (o.geometry) {
        st._geoms.add(o.geometry.uuid);
        const g = allGeoms.get(o.geometry.uuid) || { triangles: triOf(o.geometry), usage: 0, sample: '' };
        g.usage += 1;
        if (!g.sample) g.sample = o.name || o.parent?.name || '';
        allGeoms.set(o.geometry.uuid, g);
      }
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      st.materialSlots += mats.length;
      if (mats.length > 1) st.multiMaterialMeshes += 1;
      let transparent = false;
      let doubleSided = false;
      for (const m of mats) {
        if (!m) continue;
        if (!st._mats.has(m.uuid)) {
          st._mats.add(m.uuid);
          if (!allMats.has(m.uuid)) allMats.set(m.uuid, m);
        }
        if (m.transparent || m.opacity < 1) transparent = true;
        if (m.side === 2) doubleSided = true;
        for (const slot of TEX_SLOTS) {
          const t = m[slot];
          if (t && t.isTexture) {
            st._tex.add(t.uuid);
            if (!texMap.has(t.uuid)) {
              const img = t.image || {};
              const w = img.width || 0;
              const h = img.height || 0;
              texMap.set(t.uuid, { w, h, bytes: w * h * 4, slots: [slot], name: t.name || '' });
            } else if (!texMap.get(t.uuid).slots.includes(slot)) {
              texMap.get(t.uuid).slots.push(slot);
            }
          }
        }
      }
      if (transparent) st.transparentMeshes += 1;
      if (doubleSided) st.doubleSidedMeshes += 1;
    };

    const finalize = (st, keepLights = false) => {
      const out = {
        name: st.name,
        nodes: st.nodes,
        meshes: st.meshes,
        instancedMeshes: st.instancedMeshes,
        instances: st.instances,
        points: st.points,
        lines: st.lines,
        lights: st.lights,
        groups: st.groups,
        cameras: st.cameras,
        shadowCasters: st.shadowCasters,
        shadowReceivers: st.shadowReceivers,
        invisible: st.invisible,
        materialSlots: st.materialSlots,
        uniqueGeometries: st._geoms.size,
        uniqueMaterials: st._mats.size,
        uniqueTextures: st._tex.size,
        multiMaterialMeshes: st.multiMaterialMeshes,
        transparentMeshes: st.transparentMeshes,
        doubleSidedMeshes: st.doubleSidedMeshes,
        triangles: Math.round(st.triangles),
      };
      if (keepLights) out.lightList = st._lights;
      return out;
    };

    const subtreeStats = (root, name) => {
      const st = newStats(name);
      root.traverse((o) => addObject(st, o));
      return st;
    };

    // Whole scene.
    const whole = newStats('scene');
    scene.traverse((o) => addObject(whole, o));

    // Top-level scene children.
    const topLevel = [];
    for (const child of scene.children) {
      topLevel.push(subtreeStats(child, child.name || child.type));
    }

    // World districts + connectors, with per-district direct-child hotspots.
    const world = scene.getObjectByName('world:marisol-bay');
    const worldGroups = [];
    const districtHotspots = {};
    if (world) {
      for (const child of world.children) {
        const st = subtreeStats(child, child.name || child.type);
        worldGroups.push(finalize(st));
        if (child.name.startsWith('district:')) {
          const kids = [];
          for (const sub of child.children) {
            const sst = subtreeStats(sub, sub.name || sub.type);
            if (sst.meshes + sst.instancedMeshes > 0) {
              kids.push({
                name: sub.name || sub.type,
                meshes: sst.meshes,
                instancedMeshes: sst.instancedMeshes,
                instances: sst.instances,
                shadowCasters: sst.shadowCasters,
                triangles: Math.round(sst.triangles),
              });
            }
          }
          kids.sort((a, b) => (b.meshes + b.instancedMeshes) - (a.meshes + a.instancedMeshes));
          // Aggregate mesh/instanced-mesh counts by object-name prefix (first two
          // colon-separated tokens, e.g. "plaza:stairs5", "dock:a") so hotspots in
          // flat-built districts can be named even when each object is a direct child.
          const prefixMap = new Map();
          let namedMeshes = 0;
          let unnamedMeshes = 0;
          child.traverse((o) => {
            const isInst = o.isInstancedMesh === true;
            const isMesh = o.isMesh === true;
            if (!isMesh && !isInst) return;
            const nm = o.name || '';
            if (nm) namedMeshes += 1;
            else unnamedMeshes += 1;
            const key = nm ? nm.split(':').slice(0, 2).join(':') : '(unnamed)';
            const count = isInst ? o.count || 0 : 1;
            const e = prefixMap.get(key) || { prefix: key, meshes: 0, instancedMeshes: 0, instances: 0, shadowCasters: 0, triangles: 0 };
            if (isInst) {
              e.instancedMeshes += 1;
              e.instances += count;
            } else {
              e.meshes += 1;
            }
            if (o.castShadow) e.shadowCasters += 1;
            e.triangles += triOf(o.geometry) * count;
            prefixMap.set(key, e);
          });
          const topPrefixes = [...prefixMap.values()]
            .sort((a, b) => (b.meshes + b.instancedMeshes) - (a.meshes + a.instancedMeshes))
            .slice(0, 12)
            .map((e) => ({ ...e, triangles: Math.round(e.triangles) }));
          districtHotspots[child.name.replace('district:', '')] = {
            directChildren: child.children.length,
            childGroupsWithMeshes: kids.length,
            namedMeshes,
            unnamedMeshes,
            topByMeshCount: kids.slice(0, 8),
            topPrefixes,
          };
        }
      }
    } else {
      // Fallback: any top-level group holding the districts.
      for (const d of ['connectors', ...['plaza', 'park', 'industrial', 'downtown', 'waterfront']]) {
        const g = scene.getObjectByName(d === 'connectors' ? 'world:connectors' : `district:${d}`);
        if (g) worldGroups.push(finalize(subtreeStats(g, g.name)));
      }
    }

    // Material / light / texture breakdown.
    const materialTypes = {};
    let transparentMaterials = 0;
    let doubleSidedMaterials = 0;
    let materialsWithMap = 0;
    for (const m of allMats.values()) {
      const t = m.type || 'Material';
      materialTypes[t] = (materialTypes[t] || 0) + 1;
      if (m.transparent) transparentMaterials += 1;
      if (m.side === 2) doubleSidedMaterials += 1;
      if (m.map) materialsWithMap += 1;
    }

    const lights = [];
    scene.traverse((o) => {
      if (o.isLight) {
        const parent = o.parent;
        let parentName = parent?.name || parent?.type || '';
        if (parent && parent !== scene && parent.parent && parent.parent !== scene) {
          parentName = `${parent.parent.name || parent.parent.type}/${parentName}`;
        }
        lights.push({
          name: o.name || o.type,
          type: o.type,
          parent: parentName,
          castShadow: !!o.castShadow,
          intensity: o.intensity,
        });
      }
    });

    const geomEntries = [...allGeoms.values()];
    const sharedGeometries = geomEntries.filter((g) => g.usage > 1).sort((a, b) => b.usage - a.usage);
    const texEntries = [...texMap.values()].map((t) => ({
      w: t.w,
      h: t.h,
      bytes: t.bytes,
      slots: t.slots,
      name: t.name,
    }));
    const texDims = {};
    for (const t of texEntries) {
      const k = `${t.w}x${t.h}`;
      texDims[k] = (texDims[k] || 0) + 1;
    }
    const texTotalBytes = texEntries.reduce((a, t) => a + t.bytes, 0);
    const shadowCastersByTop = {};
    for (const c of topLevel) shadowCastersByTop[c.name] = c.shadowCasters;

    return {
      whole: finalize(whole),
      topLevel: topLevel.map((st) => finalize(st, true)),
      worldGroups,
      districtHotspots,
      materials: {
        unique: allMats.size,
        types: materialTypes,
        transparentMaterials,
        doubleSidedMaterials,
        materialsWithMap,
      },
      textures: {
        uniqueInSceneMaterials: texMap.size,
        estimatedBytes: texTotalBytes,
        estimatedMB: Math.round((texTotalBytes / 1048576) * 10) / 10,
        dimensions: texDims,
        largest: texEntries.sort((a, b) => b.bytes - a.bytes).slice(0, 12).map((t) => ({
          dims: `${t.w}x${t.h}`,
          mb: Math.round((t.bytes / 1048576) * 100) / 100,
          slots: t.slots,
        })),
      },
      geometries: {
        unique: allGeoms.size,
        sharedCount: sharedGeometries.length,
        totalMeshRefs: geomEntries.reduce((a, g) => a + g.usage, 0),
        topShared: sharedGeometries.slice(0, 12).map((g) => ({
          usage: g.usage,
          triangles: Math.round(g.triangles),
          sample: g.sample,
        })),
      },
      lights,
      shadowCastersByTop,
    };
  });
  // Convert raw triangle floats.
  for (const g of raw.worldGroups) g.triangles = Math.round(g.triangles);
  return raw;
}

// ---------------------------------------------------------------------------
// Environment capture
// ---------------------------------------------------------------------------
async function captureEnvironment(page, browser) {
  const inPage = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    let gpu = null;
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) {
        gpu = {
          vendor: gl.getParameter(ext.UNMASKED_VENDOR_WEBGL),
          renderer: gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
        };
      }
      gpu = gpu || {};
      gpu.version = gl.getParameter(gl.VERSION);
      gpu.shadingLanguageVersion = gl.getParameter(gl.SHADING_LANGUAGE_VERSION);
      const lose = gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
    }
    return {
      gpu,
      dpr: window.devicePixelRatio,
      viewport: [window.innerWidth, window.innerHeight],
      screen: [screen.width, screen.height],
      hardwareConcurrency: navigator.hardwareConcurrency ?? null,
      deviceMemoryGB: navigator.deviceMemory ?? null,
      userAgent: navigator.userAgent,
      heapApi: !!performance.memory,
      gcAvailable: typeof window.gc === 'function',
    };
  });
  const cdp = await page.context().newCDPSession(page);
  let sysInfo = null;
  try {
    sysInfo = await cdp.send('SystemInfo.getInfo');
  } catch {
    sysInfo = null;
  }
  let gpuInfo = null;
  try {
    gpuInfo = await cdp.send('SystemInfo.getProcessInfo');
  } catch {
    gpuInfo = null;
  }
  try {
    await cdp.detach();
  } catch {
    /* ignore */
  }
  return {
    ...inPage,
    browserVersion: browser.version(),
    gpuDevice: sysInfo?.gpu?.devices?.map((d) => ({ vendor: d.vendorString, device: d.deviceString, driver: d.driverVendor })) ?? null,
    auxAttributesGpu: sysInfo?.gpu?.auxAttributes
      ? { glRenderer: sysInfo.gpu.auxAttributes.glRenderer, glVendor: sysInfo.gpu.auxAttributes.glVendor, machineModel: sysInfo.gpu.auxAttributes.machineModelName }
      : null,
    processInfo: gpuInfo,
  };
}

// ---------------------------------------------------------------------------
// Boot + page wiring
// ---------------------------------------------------------------------------
function attachListeners(page, sink, label = 'main') {
  page.on('pageerror', (err) => {
    sink.pageErrors.push({ page: label, tMs: Date.now() - RUN_STARTED, message: err.message, stack: (err.stack || '').split('\n').slice(0, 4).join('\n') });
  });
  page.on('console', (msg) => {
    const type = msg.type();
    if (type === 'error') {
      sink.consoleErrors.push({ page: label, tMs: Date.now() - RUN_STARTED, text: msg.text().slice(0, 500) });
    } else if (type === 'warning') {
      if (sink.consoleWarnings.length < 40) sink.consoleWarnings.push({ page: label, tMs: Date.now() - RUN_STARTED, text: msg.text().slice(0, 300) });
    }
  });
  page.on('requestfailed', (req) => {
    sink.failedRequests.push({ page: label, url: req.url(), error: req.failure()?.errorText || 'failed' });
  });
  page.on('response', (res) => {
    if (res.status() >= 400) sink.badResponses.push({ page: label, status: res.status(), url: res.url() });
  });
}

async function waitReady(page, timeout = 180_000) {
  await page.waitForFunction(
    () => {
      const g = window.__GRIPTAPE__;
      if (g && g.ready) {
        if (!window.__qaReadyAt) window.__qaReadyAt = performance.now();
        return true;
      }
      return false;
    },
    null,
    { polling: 25, timeout },
  );
}

async function bootAndMeasure(browser, sink) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  const page = await context.newPage();
  attachListeners(page, sink, 'main');
  page.setDefaultTimeout(60_000);

  const wallStart = Date.now();
  const response = await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  const domContentLoadedAt = Date.now() - wallStart;
  await waitReady(page);
  const readyAt = Date.now() - wallStart;

  const nav = await page.evaluate(() => {
    window.__qa = window.__qa || {};
    const entries = performance.getEntriesByType('navigation');
    const n = entries && entries[0];
    const resources = performance.getEntriesByType('resource').map((r) => ({
      name: r.name.split('/').pop() || r.name,
      initiatorType: r.initiatorType,
      transferSize: r.transferSize || 0,
      encodedBodySize: r.encodedBodySize || 0,
      durationMs: Math.round(r.duration),
    }));
    const totalBytes = resources.reduce((a, r) => a + (r.encodedBodySize || r.transferSize || 0), 0);
    return {
      status: null,
      domContentLoadedEventEndMs: n ? Math.round(n.domContentLoadedEventEnd) : null,
      loadEventEndMs: n ? Math.round(n.loadEventEnd) : null,
      responseEndMs: n ? Math.round(n.responseEnd) : null,
      readyAtPageMs: window.__qaReadyAt ? Math.round(window.__qaReadyAt) : null,
      resourceCount: resources.length,
      resourceBytesTotal: totalBytes,
      largestResources: resources.sort((a, b) => (b.encodedBodySize || b.transferSize) - (a.encodedBodySize || a.transferSize)).slice(0, 8),
    };
  });
  nav.httpStatus = response ? response.status() : null;

  // Warm reload in the same context (browser/HTTP/WASM/shader caches warm).
  // All scene sampling below runs on this second load.
  const warmStart = Date.now();
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 });
  await waitReady(page);
  const warmReadyAt = Date.now() - warmStart;
  const warmNav = await page.evaluate(() => {
    const entries = performance.getEntriesByType('navigation');
    const n = entries && entries[0];
    return {
      readyAtPageMs: window.__qaReadyAt ? Math.round(window.__qaReadyAt) : null,
      domContentLoadedEventEndMs: n ? Math.round(n.domContentLoadedEventEnd) : null,
      loadEventEndMs: n ? Math.round(n.loadEventEnd) : null,
    };
  });

  return {
    context,
    page,
    boot: {
      cold: {
        httpStatus: nav.httpStatus,
        readyWallMs: readyAt,
        domContentLoadedAtWallMs: domContentLoadedAt,
        readyAtPageMs: nav.readyAtPageMs,
        navigation: {
          responseEndMs: nav.responseEndMs,
          domContentLoadedEventEndMs: nav.domContentLoadedEventEndMs,
          loadEventEndMs: nav.loadEventEndMs,
        },
        resources: {
          count: nav.resourceCount,
          encodedBytesTotal: nav.resourceBytesTotal,
          largest: nav.largestResources,
        },
      },
      warm: {
        readyWallMs: warmReadyAt,
        readyAtPageMs: warmNav.readyAtPageMs,
        navigation: {
          domContentLoadedEventEndMs: warmNav.domContentLoadedEventEndMs,
          loadEventEndMs: warmNav.loadEventEndMs,
        },
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Sampling routines
// ---------------------------------------------------------------------------
async function runTitle(page) {
  await page.waitForTimeout(1200);
  await waitFrames(page, 3);
  await screenshot(page, 'title.png');
  const initial = await page.evaluate(() => window.__qa.summarize(window.__GRIPTAPE__.getState()));
  const sample = await sampling(page, SAMPLE.titleMs);
  return { initial, sample };
}

async function runDistricts(page) {
  await page.evaluate(() => window.__GRIPTAPE__.startFreeSkate());
  await page.waitForFunction(() => window.__GRIPTAPE__.getState().flow === 'playing', null, { timeout: 20_000, polling: 50 });
  await settle(page, 1000, 3);
  const out = {};
  for (const id of DISTRICTS) {
    await page.evaluate((district) => window.__GRIPTAPE__.teleport(district), id);
    await settle(page, 1100, 3);
    await screenshot(page, `district-${id}.png`);
    const sample = await sampling(page, SAMPLE.districtMs);
    out[id] = sample;
    log(
      `district ${id.padEnd(10)} fps~${sample.fpsEstimated.toFixed(1)} med=${sample.frameMs.median}ms p95=${sample.frameMs.p95}ms ` +
        `calls=${sample.drawCalls?.median ?? '?'} tris=${sample.triangles?.median ?? '?'} dist=${sample.after?.districtId}`,
    );
  }
  return out;
}

async function runActivities(page) {
  const out = {};

  // --- Cruise: hold push, oscillate steering --------------------------------
  await page.evaluate(() => window.__GRIPTAPE__.teleport('plaza'));
  await settle(page, 1000, 3);
  const cruise = await page.evaluate(async (durationMs) => {
    const d = window.__GRIPTAPE__;
    d.clearVirtual();
    d.setVirtualAction('push', true);
    let sign = 1;
    let flips = 0;
    const steer = setInterval(() => {
      sign = -sign;
      flips += 1;
      d.setVirtualAxes(sign * 0.55, 0, 0);
    }, 550);
    try {
      const raw = await window.__qa.sample(durationMs);
      raw.extra = { steerFlips: flips, hud: { score: d.getState().score.totalScore, tricksLanded: d.getState().score.tricksLanded } };
      return raw;
    } finally {
      clearInterval(steer);
      d.clearVirtual();
    }
  }, SAMPLE.activityMs);
  out.cruise = finalizeSample(cruise);
  log(`activity cruise      fps~${out.cruise.fpsEstimated.toFixed(1)} med=${out.cruise.frameMs.median}ms modes=${JSON.stringify(out.cruise.modeBreakdown)} speedMax=${out.cruise.speed?.max} fx%=${out.cruise.fxActiveFramesPct}`);

  // --- Air tricks: deterministic push → charge → pop → flip/grab/spin → land cycles
  await page.evaluate(() => {
    const d = window.__GRIPTAPE__;
    d.clearVirtual();
    d.teleport('plaza');
  });
  await settle(page, 800, 2);
  const tricks = await page.evaluate(async (durationMs) => {
    const d = window.__GRIPTAPE__;
    const trickNames = ['kickflip', 'heelflip', 'shoveit', 'kickflip'];
    let cycle = 0;
    let trickEvents = 0;
    let landedClean = 0;
    let bails = 0;
    const runCycle = () => {
      d.clearVirtual();
      d.teleport('plaza');
      d.setVirtualAction('push', true);
      d.advance(2.4);
      d.setVirtualAction('push', false);
      d.setVirtualAction('jump', true);
      d.advance(0.45);
      d.setVirtualAction('jump', false);
      d.advance(0.05);
      d.pulseAction(trickNames[cycle % trickNames.length]);
      const grab = cycle % 2 === 0;
      d.advance(0.22);
      if (grab) d.setVirtualAction('grab', true);
      if (grab) d.advance(0.18);
      if (grab) d.setVirtualAction('grab', false);
      d.advance(2.0); // land, landing grace, combo bank (1.15 s)
      const s2 = d.getState();
      trickEvents += s2.score.tricksLanded;
      if (s2.player.mode === 'bail') bails += 1;
      else if (s2.player.grounded && s2.score.totalScore > 0) landedClean += 1;
      d.clearVirtual();
      cycle += 1;
    };
    const pending = window.__qa.sample(durationMs);
    runCycle(); // first cycle right at the start of the recorded window
    const timer = setInterval(runCycle, 620);
    try {
      const raw = await pending;
      clearInterval(timer);
      raw.extra = { cycles: cycle, tricksLandedSum: trickEvents, cleanLandings: landedClean, bails };
      raw.after = window.__qa.summarize(d.getState());
      raw.finalFx = window.__qa.fxActiveNames();
      return raw;
    } finally {
      clearInterval(timer);
      d.clearVirtual();
    }
  }, SAMPLE.activityMs);
  out.airTricks = finalizeSample(tricks);
  log(`activity airTricks   fps~${out.airTricks.fpsEstimated.toFixed(1)} med=${out.airTricks.frameMs.median}ms modes=${JSON.stringify(out.airTricks.modeBreakdown)} cycles=${out.airTricks.extra?.cycles} tricks=${out.airTricks.extra?.tricksLandedSum} fx%=${out.airTricks.fxActiveFramesPct}`);

  // --- Grind VFX: enter the 19 m north-terrace rail, balance-feedback driver, re-enter on loss
  await page.evaluate(() => {
    const d = window.__GRIPTAPE__;
    d.clearVirtual();
    d.teleport('plaza');
  });
  await settle(page, 700, 2);
  const grind = await page.evaluate(async ({ durationMs, targetId }) => {
    const d = window.__GRIPTAPE__;
    const rail = d.getWorld().grinds.find((g) => g.id === targetId) || d.getWorld().grinds.find((g) => g.surface === 'metal' && g.start.y === g.end.y);
    if (!rail) return { error: 'no grind target found', dts: [], wallMs: 0 };
    const len = Math.hypot(rail.end.x - rail.start.x, rail.end.z - rail.start.z);
    const ux = (rail.end.x - rail.start.x) / len;
    const uz = (rail.end.z - rail.start.z) / len;
    const yaw = Math.atan2(-ux, -uz);
    const enterGrind = () => {
      d.clearVirtual();
      d.teleportPose({ position: { x: rail.start.x - ux * 2.5, y: 0, z: rail.start.z - uz * 2.5 }, yaw, districtId: 'plaza' });
      d.advance(0.2);
      d.setVirtualAction('push', true);
      let phase = 'approach';
      let hold = 0;
      for (let i = 0; i < 420; i++) {
        const s = d.getState();
        if (s.player.mode === 'grind') return true;
        if (s.flow !== 'playing') return false;
        const along = (s.player.position.x - rail.start.x) * ux + (s.player.position.z - rail.start.z) * uz;
        if (phase === 'approach') {
          if ((along > -1.4 && s.player.speed > 3.2) || along > -0.4) {
            d.setVirtualAction('jump', true);
            phase = 'charge';
            hold = 0;
          }
        } else if (phase === 'charge') {
          hold += 1 / 60;
          if (hold >= 0.28) {
            d.setVirtualAction('jump', false);
            phase = 'pop';
          }
        } else if (phase === 'pop') {
          if (!s.player.grounded && s.player.position.y > rail.start.y - 0.15) {
            d.pulseAction('grind');
            phase = 'check';
          }
        } else if (phase === 'check' && s.player.grounded) {
          return false;
        }
        d.advance(1 / 60);
      }
      return d.getState().player.mode === 'grind';
    };
    let entries = 0;
    let lost = 0;
    if (enterGrind()) entries += 1;
    let driverTicks = 0;
    let bails = 0;
    const driver = setInterval(() => {
      driverTicks += 1;
      const s = d.getState();
      if (s.flow !== 'playing') return;
      if (s.player.mode === 'grind') {
        d.setVirtualAxes(Math.max(-1, Math.min(1, -s.player.balance * 2.4)), 0, 0);
        d.advance(0.02);
      } else if (s.player.mode === 'bail') {
        bails += 1;
      } else {
        lost += 1;
        if (enterGrind()) entries += 1;
      }
    }, 70);
    try {
      const raw = await window.__qa.sample(durationMs);
      raw.extra = { targetId: rail.id, railLength: Math.round(len * 10) / 10, entries, lost, driverTicks, bailTicks: bails };
      raw.after = window.__qa.summarize(d.getState());
      raw.finalFx = window.__qa.fxActiveNames();
      return raw;
    } finally {
      clearInterval(driver);
      d.clearVirtual();
    }
  }, { durationMs: SAMPLE.activityMs, targetId: GRIND_TARGET_ID });
  out.grind = finalizeSample(grind);
  log(`activity grind       fps~${out.grind.fpsEstimated.toFixed(1)} med=${out.grind.frameMs.median}ms modes=${JSON.stringify(out.grind.modeBreakdown)} entries=${out.grind.extra?.entries} fx%=${out.grind.fxActiveFramesPct}`);

  await page.evaluate(() => {
    const d = window.__GRIPTAPE__;
    d.clearVirtual();
    d.teleport('plaza');
  });
  await settle(page, 500, 2);
  return out;
}

async function runMenus(page) {
  const out = {};
  await page.evaluate(() => window.__GRIPTAPE__.pause('pause'));
  await settle(page, 500, 2);

  const screens = ['pause', 'settings', 'challenges', 'customize', 'controls'];
  for (const screen of screens) {
    if (screen !== 'pause') {
      await page.evaluate((s) => window.__GRIPTAPE__.showScreen(s), screen);
      await settle(page, 350, 2);
    }
    await screenshot(page, `menu-${screen}.png`);
    const sample = await sampling(page, SAMPLE.menuMs);
    out[screen] = sample;
    log(`menu ${screen.padEnd(10)} fps~${sample.fpsEstimated.toFixed(1)} med=${sample.frameMs.median}ms calls=${sample.drawCalls?.median} flow=${sample.after?.flow} screen=${sample.after?.screen}`);
  }
  // Settings live toggle while the settings menu is open (non-quality keys).
  await page.evaluate(() => window.__GRIPTAPE__.showScreen('settings'));
  await page.waitForTimeout(200);
  const toggles = await page.evaluate(() => {
    const d = window.__GRIPTAPE__;
    const out = {};
    for (const [key, value] of [['showFps', true], ['motionIntensity', 0.2], ['cameraRoll', false], ['invertY', true], ['units', 'imperial'], ['uiScale', 1.2]]) {
      d.setSetting(key, value);
      out[key] = value;
    }
    const stored = JSON.parse(localStorage.getItem('griptape:settings:v1') || '{}');
    // Restore defaults that could affect later visuals/perf.
    for (const [key, value] of [['showFps', false], ['motionIntensity', 0.8], ['cameraRoll', true], ['invertY', false], ['units', 'metric'], ['uiScale', 1.0]]) {
      d.setSetting(key, value);
    }
    return { applied: out, persistedSample: { showFps: stored.showFps, motionIntensity: stored.motionIntensity, cameraRoll: stored.cameraRoll, uiScale: stored.uiScale }, errors: d.getState().errors };
  });
  await page.evaluate(() => window.__GRIPTAPE__.resume());
  await page.waitForFunction(() => window.__GRIPTAPE__.getState().flow === 'playing', null, { timeout: 15_000, polling: 50 });
  await settle(page, 400, 2);
  out.settingsToggles = toggles;
  return out;
}

async function runQualityPresets(page) {
  const presets = {};
  await page.evaluate(() => window.__GRIPTAPE__.teleport('plaza'));
  await settle(page, 900, 3);
  for (const quality of QUALITY_LEVELS) {
    await page.evaluate((q) => window.__GRIPTAPE__.setSetting('quality', q), quality);
    // Quality switches flip material.needsUpdate and resize/reallocate the shadow
    // map, so give shaders a few extra frames to recompile before sampling.
    await settle(page, 1400, 5);
    const runtime = await readQualityState(page);
    await screenshot(page, `quality-${quality}.png`);
    const sample = await sampling(page, SAMPLE.qualityMs);
    presets[quality] = { runtimeBefore: runtime, sample };
    log(
      `quality ${quality.padEnd(6)} fps~${sample.fpsEstimated.toFixed(1)} med=${sample.frameMs.median}ms calls=${sample.drawCalls?.median} tris=${sample.triangles?.median} ` +
        `shadow=${runtime.sun.castShadow ? `${runtime.sun.mapSize?.[0]}px` : 'off'} map=${runtime.sun.shadowMapAllocated ? runtime.sun.shadowMapDims?.join('x') : 'none'} buf=${runtime.canvasBuffer?.join('x')} errs=${runtime.errors.length}`,
    );
  }
  await page.evaluate(() => window.__GRIPTAPE__.setSetting('quality', 'high'));
  await settle(page, 1400, 5);
  const restored = await readQualityState(page);
  return { presets, restored };
}

async function runDprVerification(browser, sink) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2 });
  const page = await context.newPage();
  attachListeners(page, sink, 'dpr2');
  page.setDefaultTimeout(90_000);
  const out = { deviceScaleFactor: 2, presets: {} };
  try {
    await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    await waitReady(page);
    await page.evaluate(() => {
      const d = window.__GRIPTAPE__;
      d.startFreeSkate();
      d.teleport('plaza');
    });
    await page.waitForTimeout(900);
    for (const quality of QUALITY_LEVELS) {
      await page.evaluate((q) => window.__GRIPTAPE__.setSetting('quality', q), quality);
      await page.waitForTimeout(700);
      await waitFrames(page, 2);
      const rt = await readQualityState(page);
      out.presets[quality] = {
        devicePixelRatio: rt.devicePixelRatio,
        viewport: rt.viewport,
        canvasBuffer: rt.canvasBuffer,
        effectivePixelRatio: rt.effectivePixelRatio,
        shadowMapSize: rt.sun.mapSize?.[0] ?? null,
        castShadow: rt.sun.castShadow,
        errors: rt.errors,
      };
    }
    out.ok = true;
  } catch (err) {
    out.ok = false;
    out.error = String(err);
  } finally {
    await context.close();
  }
  return out;
}

async function runResolutionScaling(page) {
  const sizes = [
    [1440, 900],
    [960, 600],
    [640, 400],
    [320, 200],
  ];
  const out = [];
  await page.evaluate(() => window.__GRIPTAPE__.teleport('plaza'));
  await settle(page, 800, 2);
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await settle(page, 1100, 4);
    const rt = await readQualityState(page);
    const sample = await sampling(page, SAMPLE.resolutionMs);
    out.push({
      viewport: [width, height],
      pixels: width * height,
      canvasBuffer: rt.canvasBuffer,
      effectivePixelRatio: rt.effectivePixelRatio,
      pixelRatio: sample.fpsEstimated,
      sample,
    });
    log(`resolution ${width}x${height} fps~${sample.fpsEstimated.toFixed(1)} med=${sample.frameMs.median}ms p95=${sample.frameMs.p95}ms calls=${sample.drawCalls?.median}`);
  }
  await page.setViewportSize(VIEWPORT);
  await settle(page, 1200, 4);
  const restored = await readQualityState(page);
  return { points: out, restored };
}

// ---------------------------------------------------------------------------
// Stability soak
// ---------------------------------------------------------------------------
async function runSoak(page, seconds) {
  const out = {
    targetSeconds: seconds,
    durationSec: 0,
    actionLog: {
      iterations: 0,
      teleports: 0,
      pushes: 0,
      challengesStarted: 0,
      challengesSkipped: 0,
      replaysStarted: 0,
      replaysFailed: 0,
      replayCamerasCycled: 0,
      settingChanges: 0,
      qualitySwitches: 0,
      pauseResume: 0,
      markersPlaced: 0,
    },
  };
  // Ensure clean playing state.
  await page.evaluate(() => {
    const d = window.__GRIPTAPE__;
    d.clearVirtual();
    const s = d.getState();
    if (s.flow === 'replay') d.exitReplay();
    if (s.flow === 'paused') d.resume();
    if (d.getState().flow !== 'playing') d.startFreeSkate();
    if (d.getState().activeChallengeId) d.cancelChallenge();
    d.setSetting('quality', 'high');
    d.teleport('plaza');
  });
  await settle(page, 900, 3);

  // Warm-up pass: exercise every action the soak will perform once (push/carve,
  // trick + landing VFX, replay, marker, quality switch, pause/resume and every
  // available challenge) so lazily-uploaded GPU resources (district textures,
  // VFX pools, marker label textures, shadow maps) exist BEFORE the retention
  // baseline is recorded. Only then is growth during the soak meaningful.
  const warmup = await page.evaluate(async () => {
    const d = window.__GRIPTAPE__;
    const twoFrames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const out = { challengesWarmed: 0 };
    d.clearVirtual();
    d.teleport('plaza');
    d.setVirtualAction('push', true);
    d.advance(1.2);
    d.setVirtualAxes(0.4, 0, 0);
    d.advance(0.8);
    d.setVirtualAction('push', false);
    d.setVirtualAxes(0, 0, 0);
    d.setVirtualAction('jump', true);
    d.advance(0.45);
    d.setVirtualAction('jump', false);
    d.advance(0.05);
    d.pulseAction('kickflip');
    d.advance(0.25);
    d.setVirtualAction('grab', true);
    d.advance(0.18);
    d.setVirtualAction('grab', false);
    d.advance(2.0);
    d.clearVirtual();
    d.setVirtualAction('push', true);
    d.advance(0.9);
    d.setVirtualAction('push', false);
    d.startReplay();
    await twoFrames();
    d.replayCamera();
    await twoFrames();
    d.exitReplay();
    await twoFrames();
    d.pulseAction('placeMarker');
    d.advance(0.05);
    d.setSetting('quality', 'low');
    await twoFrames();
    d.setSetting('quality', 'high');
    await twoFrames();
    d.pause('pause');
    await twoFrames();
    d.resume();
    await twoFrames();
    const ids = d
      .getChallenges()
      .filter((c) => c.status !== 'locked' && c.status !== 'completed')
      .map((c) => c.id);
    for (const id of ids) {
      if (d.getState().flow !== 'playing') d.resume();
      if (d.startChallenge(id)) {
        d.setVirtualAction('push', true);
        d.advance(0.25);
        d.clearVirtual();
        await twoFrames();
        if (d.getState().flow === 'playing' && d.getState().activeChallengeId) d.cancelChallenge();
        await twoFrames();
        out.challengesWarmed += 1;
      }
    }
    d.clearVirtual();
    if (d.getState().flow === 'replay') d.exitReplay();
    if (d.getState().flow === 'paused') d.resume();
    if (d.getState().flow !== 'playing') d.startFreeSkate();
    if (d.getState().activeChallengeId) d.cancelChallenge();
    d.teleport('plaza');
    await twoFrames();
    return out;
  });
  out.warmup = warmup;
  log(`soak warm-up done (challenges warmed: ${warmup.challengesWarmed}); collecting baseline…`);
  await settle(page, 700, 3);

  // Force GC so the baseline is "settled retained heap".
  await forceGc(page);
  const baselineMem = await readMem(page);
  const baselineScene = await collectSceneInventory(page);

  const availableChallenges = await page.evaluate(() =>
    window.__GRIPTAPE__
      .getChallenges()
      .filter((c) => c.status !== 'locked' && c.status !== 'completed')
      .map((c) => c.id),
  );

  const soakStart = Date.now();
  const timeline = [];
  const actionLog = out.actionLog;
  await page.evaluate(() => {
    window.__qa.startFrameRecorder();
  });

  let iter = 0;
  while ((Date.now() - soakStart) / 1000 < seconds) {
    const iterStart = Date.now();
    const district = DISTRICTS[iter % DISTRICTS.length];

    // 1) Teleport + push/carve via deterministic advance (records replay frames).
    await page.evaluate(
      ({ district, iter }) => {
        const d = window.__GRIPTAPE__;
        window.__qa.mark(`teleport:${district}`);
        d.clearVirtual();
        d.teleport(district);
        d.setVirtualAction('push', true);
        d.advance(1.0);
        d.setVirtualAxes(iter % 2 === 0 ? 0.45 : -0.45, 0, 0);
        d.advance(0.8);
        d.setVirtualAction('push', false);
        d.setVirtualAxes(0, 0, 0);
        window.__qa.mark('push-carve');
      },
      { district, iter },
    );
    actionLog.teleports += 1;
    actionLog.pushes += 1;
    await page.waitForTimeout(420);

    // 2) Challenge start → push → cancel.
    let challengeId = availableChallenges.length ? availableChallenges[iter % availableChallenges.length] : null;
    if (challengeId) {
      const started = await page.evaluate((id) => {
        const d = window.__GRIPTAPE__;
        window.__qa.mark(`challenge-start:${id}`);
        const ok = !!d.startChallenge(id);
        if (ok) {
          d.setVirtualAction('push', true);
          d.advance(0.6);
          d.setVirtualAction('push', false);
        }
        return ok;
      }, challengeId);
      if (started) actionLog.challengesStarted += 1;
      else actionLog.challengesSkipped += 1;
      await page.waitForTimeout(320);
      await page.evaluate(() => {
        const d = window.__GRIPTAPE__;
        window.__qa.mark('challenge-cancel');
        if (d.getState().activeChallengeId) d.cancelChallenge();
        d.clearVirtual();
      });
    } else {
      actionLog.challengesSkipped += 1;
    }
    await page.waitForTimeout(160);

    // 3) Replay: make sure frames exist, start, cycle camera, exit.
    const replayRes = await page.evaluate(() => {
      const d = window.__GRIPTAPE__;
      const s0 = d.getState();
      if (s0.flow !== 'playing') return { started: false, reason: `flow=${s0.flow}` };
      d.clearVirtual();
      d.setVirtualAction('push', true);
      d.advance(0.9);
      d.setVirtualAction('push', false);
      const ok = !!d.startReplay();
      window.__qa.mark(ok ? 'replay-start' : 'replay-skip');
      return { started: ok, flow: d.getState().flow };
    });
    if (replayRes.started) {
      actionLog.replaysStarted += 1;
      await page.waitForTimeout(380);
      const cam = await page.evaluate(() => {
        const d = window.__GRIPTAPE__;
        if (d.getState().flow !== 'replay') return false;
        window.__qa.mark('replay-camera');
        d.replayCamera();
        return true;
      });
      if (cam) actionLog.replayCamerasCycled += 1;
      await page.waitForTimeout(300);
      await page.evaluate(() => {
        const d = window.__GRIPTAPE__;
        window.__qa.mark('replay-exit');
        if (d.getState().flow === 'replay') d.exitReplay();
      });
    } else {
      actionLog.replaysFailed += 1;
    }
    await page.waitForTimeout(180);

    // 4) Settings toggles + periodic quality switch (low → high) + pause/resume.
    const settingsRes = await page.evaluate((iter) => {
      const d = window.__GRIPTAPE__;
      const out = { changes: 0, qualitySwitched: false };
      if (d.getState().flow === 'replay') d.exitReplay();
      if (d.getState().flow === 'paused') d.resume();
      d.setSetting('showFps', iter % 2 === 0);
      d.setSetting('motionIntensity', 0.4);
      d.setSetting('headBob', false);
      d.setSetting('cameraRoll', false);
      out.changes += 4;
      if (iter % 2 === 0) {
        window.__qa.mark('quality-low');
        d.setSetting('quality', 'low');
        out.qualitySwitched = true;
        out.changes += 1;
      }
      return out;
    }, iter);
    await page.waitForTimeout(240);
    const settingsRes2 = await page.evaluate((iter) => {
      const d = window.__GRIPTAPE__;
      const out = { changes: 0, qualitySwitched: false };
      d.setSetting('motionIntensity', 0.8);
      d.setSetting('headBob', true);
      d.setSetting('cameraRoll', true);
      d.setSetting('showFps', false);
      out.changes += 4;
      if (iter % 2 === 0) {
        window.__qa.mark('quality-high');
        d.setSetting('quality', 'high');
        out.qualitySwitched = true;
        out.changes += 1;
      }
      return out;
    }, iter);
    await page.waitForTimeout(220);
    actionLog.settingChanges += settingsRes.changes + settingsRes2.changes;
    if (settingsRes.qualitySwitched) actionLog.qualitySwitches += 1;
    if (settingsRes2.qualitySwitched) actionLog.qualitySwitches += 1;

    // 5) Pause → resume (plus a session marker placement every few iterations).
    const placedMarker = await page.evaluate((iter) => {
      const d = window.__GRIPTAPE__;
      let placed = false;
      if (iter % 3 === 0) {
        const before = d.getState().markers;
        d.pulseAction('placeMarker');
        d.advance(0.05);
        placed = d.getState().markers > before;
      }
      window.__qa.mark('pause');
      d.pause('pause');
      return placed;
    }, iter);
    if (placedMarker) actionLog.markersPlaced += 1;
    await page.waitForTimeout(260);
    await page.evaluate(() => {
      window.__qa.mark('resume');
      window.__GRIPTAPE__.resume();
    });
    await page.waitForTimeout(240);
    actionLog.pauseResume += 1;
    actionLog.iterations += 1;

    // 6) Retention sample (force GC first).
    await forceGc(page);
    const mem = await readMem(page);
    timeline.push({
      iter,
      tSec: round1((Date.now() - soakStart) / 1000),
      iterMs: Date.now() - iterStart,
      district,
      challengeId,
      ...mem,
    });
    if (iter % 4 === 0) {
      log(
        `soak iter ${String(iter).padStart(2)} t=${timeline[timeline.length - 1].tSec}s heap=${mem.heapUsedMB}MB geo=${mem.geometries} tex=${mem.textures} calls=${mem.drawCalls} errors=${mem.errors}`,
      );
    }
    iter += 1;
  }

  out.durationSec = round1((Date.now() - soakStart) / 1000);
  const recorder = await page.evaluate(() => window.__qa.stopFrameRecorder());
  await forceGc(page);
  const finalMem = await readMem(page);
  await settle(page, 300, 2);
  const finalScene = await collectSceneInventory(page);

  // Frame recorder analysis, correlated with action phase marks.
  let frameSummary = null;
  let topSpikes = [];
  const marks = ((recorder && recorder.marks) || []).map(([t, label]) => ({ tMs: t, label }));
  if (recorder && recorder.items.length) {
    const dts = recorder.items.map((it) => it[1]);
    const sorted = [...dts].sort((a, b) => a - b);
    const totalMs = dts.reduce((a, b) => a + b, 0);
    frameSummary = {
      intervals: dts.length,
      wallMs: recorder.durationMs,
      fpsEstimated: round2((dts.length / Math.max(1, totalMs)) * 1000),
      frameMs: {
        mean: round2(avg(dts)),
        median: round2(percentile(sorted, 50)),
        p95: round2(percentile(sorted, 95)),
        p99: round2(percentile(sorted, 99)),
        worst: round2(sorted[sorted.length - 1]),
      },
      longFrames: {
        gt33ms: dts.filter((v) => v > LONG_FRAME_MS).length,
        gt50ms: dts.filter((v) => v > 50).length,
        gt100ms: dts.filter((v) => v > 100).length,
        gt250ms: dts.filter((v) => v > 250).length,
        gt500ms: dts.filter((v) => v > 500).length,
      },
      phaseCounts: countBy(marks.map((m) => m.label.split(':')[0])),
    };
    topSpikes = [...recorder.items]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map((it) => {
        const tMs = it[0];
        const before = marks.filter((m) => m.tMs <= tMs + 5);
        const last = before[before.length - 1] ?? null;
        const nearby = marks.filter((m) => m.tMs >= tMs - 900 && m.tMs <= tMs + 60).map((m) => `${m.label}@${((tMs - m.tMs) / 1000).toFixed(2)}s`);
        return {
          tSec: round2(tMs / 1000),
          dtMs: it[1],
          lastPhase: last ? last.label : null,
          sincePhaseMs: last ? Math.round(tMs - last.tMs) : null,
          phasesNearby: nearby,
        };
      });
  }
  out.phaseMarks = marks.map((m) => ({ tSec: round2(m.tMs / 1000), label: m.label }));

  // Heap growth analysis (retained heap after forced GC).
  const heapPoints = timeline.map((t) => ({ x: t.tSec, y: t.heapUsedMB })).filter((p) => typeof p.y === 'number');
  const heapSlopePerMin = linearSlope(heapPoints) * 60;
  const first3 = timeline.slice(0, 3).map((t) => t.heapUsedMB).filter((v) => typeof v === 'number');
  const last3 = timeline.slice(-3).map((t) => t.heapUsedMB).filter((v) => typeof v === 'number');
  const heapValues = timeline.map((t) => t.heapUsedMB).filter((v) => typeof v === 'number');
  const geoValues = timeline.map((t) => t.geometries).filter((v) => typeof v === 'number');
  const texValues = timeline.map((t) => t.textures).filter((v) => typeof v === 'number');
  const callsValues = timeline.map((t) => t.drawCalls).filter((v) => typeof v === 'number');

  out.baseline = { mem: baselineMem, scene: baselineScene };
  out.final = { mem: finalMem, scene: finalScene };
  out.timeline = timeline;
  out.soakFrames = frameSummary;
  out.topSpikeFrames = topSpikes;
  out.summary = {
    iterations: actionLog.iterations,
    heapUsedMB: {
      baseline: baselineMem.heapUsedMB,
      final: finalMem.heapUsedMB,
      peak: heapValues.length ? Math.max(...heapValues) : null,
      min: heapValues.length ? Math.min(...heapValues) : null,
      delta: baselineMem.heapUsedMB != null && finalMem.heapUsedMB != null ? round1(finalMem.heapUsedMB - baselineMem.heapUsedMB) : null,
      first3Avg: first3.length ? round1(avg(first3)) : null,
      last3Avg: last3.length ? round1(avg(last3)) : null,
      slopeMBPerMin: round2(heapSlopePerMin),
    },
    geometries: {
      baseline: baselineMem.geometries,
      final: finalMem.geometries,
      delta: finalMem.geometries - baselineMem.geometries,
      min: geoValues.length ? Math.min(...geoValues) : null,
      max: geoValues.length ? Math.max(...geoValues) : null,
    },
    textures: {
      baseline: baselineMem.textures,
      final: finalMem.textures,
      delta: finalMem.textures - baselineMem.textures,
      min: texValues.length ? Math.min(...texValues) : null,
      max: texValues.length ? Math.max(...texValues) : null,
    },
    drawCalls: statsOf(callsValues),
    sceneObjects: {
      nodesDelta: finalScene.whole.nodes - baselineScene.whole.nodes,
      meshesDelta: finalScene.whole.meshes - baselineScene.whole.meshes,
      instancedMeshesDelta: finalScene.whole.instancedMeshes - baselineScene.whole.instancedMeshes,
      uniqueGeometriesDelta: finalScene.whole.uniqueGeometries - baselineScene.whole.uniqueGeometries,
      uniqueMaterialsDelta: finalScene.whole.uniqueMaterials - baselineScene.whole.uniqueMaterials,
      uniqueTexturesDelta: finalScene.whole.uniqueTextures - baselineScene.whole.uniqueTextures,
      shadowCastersDelta: finalScene.whole.shadowCasters - baselineScene.whole.shadowCasters,
    },
    stateErrors: finalMem.errors,
    finalFlow: finalMem.flow,
  };
  return out;
}

// ---------------------------------------------------------------------------
// Aggregate summary + console report
// ---------------------------------------------------------------------------
function buildSummary(results) {
  const s = {};
  const d = results.scenes.districts;
  s.bootReadyWallMs = results.boot.cold.readyWallMs;
  s.bootReadyPageMs = results.boot.cold.readyAtPageMs;
  s.bootWarmWallMs = results.boot.warm.readyWallMs;
  s.bootWarmPageMs = results.boot.warm.readyAtPageMs;
  s.title = { fps: results.scenes.title.sample.fpsEstimated, medianMs: results.scenes.title.sample.frameMs.median, p95Ms: results.scenes.title.sample.frameMs.p95, drawCalls: results.scenes.title.sample.drawCalls?.median, triangles: results.scenes.title.sample.triangles?.median };
  s.districts = {};
  for (const id of DISTRICTS) {
    const it = d[id];
    s.districts[id] = { fps: it.fpsEstimated, medianMs: it.frameMs.median, p95Ms: it.frameMs.p95, drawCalls: it.drawCalls?.median, triangles: it.triangles?.median, geometries: it.geometryCountAfter, textures: it.textureCountAfter };
  }
  s.activity = {};
  for (const [k, v] of Object.entries(results.scenes.activity)) {
    s.activity[k] = { fps: v.fpsEstimated, medianMs: v.frameMs.median, p95Ms: v.frameMs.p95, drawCalls: v.drawCalls?.median, triangles: v.triangles?.median, fxActiveFramesPct: v.fxActiveFramesPct, fxNameFrames: v.fxNameFrames, modes: v.modeBreakdown, extra: v.extra };
  }
  s.menus = {};
  for (const [k, v] of Object.entries(results.scenes.menus)) {
    if (k === 'settingsToggles') continue;
    s.menus[k] = { fps: v.fpsEstimated, medianMs: v.frameMs.median, p95Ms: v.frameMs.p95, drawCalls: v.drawCalls?.median };
  }
  s.quality = {};
  for (const q of QUALITY_LEVELS) {
    const p = results.quality.presets[q];
    s.quality[q] = { fps: p.sample.fpsEstimated, medianMs: p.sample.frameMs.median, p95Ms: p.sample.frameMs.p95, drawCalls: p.sample.drawCalls?.median, triangles: p.sample.triangles?.median, shadow: p.runtimeBefore.sun, fog: p.runtimeBefore.fog, effectivePixelRatio: p.runtimeBefore.effectivePixelRatio };
  }
  s.resolutionScaling = results.resolutionScaling.points.map((p) => ({ viewport: p.viewport, fps: p.sample.fpsEstimated, medianMs: p.sample.frameMs.median, drawCalls: p.sample.drawCalls?.median }));
  s.dpr2 = results.quality.dpr2.ok ? Object.fromEntries(Object.entries(results.quality.dpr2.presets).map(([q, v]) => [q, { canvasBuffer: v.canvasBuffer, effectivePixelRatio: v.effectivePixelRatio, shadowMapSize: v.shadowMapSize }])) : { error: results.quality.dpr2.error };
  s.soak = results.stability.summary;
  s.soakFrames = results.stability.soakFrames;
  s.errors = {
    pageErrors: results.errors.pageErrors.length,
    consoleErrors: results.errors.consoleErrors.length,
    failedRequests: results.errors.failedRequests.length,
    badResponses: results.errors.badResponses.length,
    stateErrorsFinal: results.stability.summary.stateErrors,
  };
  s.sceneInventory = {
    whole: results.sceneInventory.whole,
    materials: results.sceneInventory.materials,
    textures: { uniqueInSceneMaterials: results.sceneInventory.textures.uniqueInSceneMaterials, estimatedMB: results.sceneInventory.textures.estimatedMB },
    geometries: { unique: results.sceneInventory.geometries.unique, sharedCount: results.sceneInventory.geometries.sharedCount, totalMeshRefs: results.sceneInventory.geometries.totalMeshRefs },
    lightsTotal: results.sceneInventory.lights.length,
  };
  return s;
}

function printReport(results) {
  const s = results.summary;
  const line = '─'.repeat(94);
  console.log('\n' + line);
  console.log('GRIPTAPE PERFORMANCE QA — SUMMARY');
  console.log(line);
  console.log(`URL: ${results.meta.url}  |  ready: cold ${s.bootReadyWallMs} ms wall (page ${s.bootReadyPageMs} ms) | warm reload ${s.bootWarmWallMs} ms wall (page ${s.bootWarmPageMs} ms)`);
  console.log(`Env: ${results.environment.browserVersion} headless, viewport ${VIEWPORT.width}x${VIEWPORT.height}, DPR ${results.environment.dpr}, quality high (default)`);
  const renderer = results.environment.gpu?.renderer || 'unknown';
  console.log(`GPU: ${renderer}`);
  console.log(
    renderer.includes('SwiftShader')
      ? 'NOTE: SwiftShader = CPU software rendering; absolute FPS is NOT representative of real GPUs.\n'
      : 'NOTE: headless Chrome uses this renderer via ANGLE; absolute FPS is NOT representative of mainstream dGPU hardware.\n',
  );
  console.log('Scene            fps~   median   p95     calls  tris     notes');
  console.log(`title            ${String(s.title.fps).padEnd(6)} ${String(s.title.medianMs).padEnd(8)} ${String(s.title.p95Ms).padEnd(7)} ${String(s.title.drawCalls).padEnd(6)} ${String(s.title.triangles).padEnd(8)}`);
  for (const id of DISTRICTS) {
    const d = s.districts[id];
    console.log(`${('district ' + id).padEnd(16)} ${String(d.fps).padEnd(6)} ${String(d.medianMs).padEnd(8)} ${String(d.p95Ms).padEnd(7)} ${String(d.drawCalls).padEnd(6)} ${String(d.triangles).padEnd(8)}`);
  }
  for (const [k, v] of Object.entries(s.activity)) {
    console.log(`${('activity ' + k).padEnd(16)} ${String(v.fps).padEnd(6)} ${String(v.medianMs).padEnd(8)} ${String(v.p95Ms).padEnd(7)} ${String(v.drawCalls).padEnd(6)} ${String(v.triangles).padEnd(8)} fx-active ${v.fxActiveFramesPct}%`);
  }
  for (const [k, v] of Object.entries(s.menus)) {
    console.log(`${('menu ' + k).padEnd(16)} ${String(v.fps).padEnd(6)} ${String(v.medianMs).padEnd(8)} ${String(v.p95Ms).padEnd(7)} ${String(v.drawCalls).padEnd(6)}`);
  }
  console.log('\nQuality presets (plaza spawn, DPR 1):');
  for (const q of QUALITY_LEVELS) {
    const p = s.quality[q];
    console.log(`  ${q.padEnd(6)} fps~${String(p.fps).padEnd(5)} med=${String(p.medianMs).padEnd(6)} calls=${String(p.drawCalls).padEnd(5)} tris=${String(p.triangles).padEnd(6)} shadow=${p.shadow.castShadow ? p.shadow.mapSize?.[0] + 'px' : 'off'} ratio=${p.effectivePixelRatio}`);
  }
  console.log('  DPR 2 context:', JSON.stringify(s.dpr2));
  console.log('\nResolution scaling (plaza, high):');
  for (const p of s.resolutionScaling) console.log(`  ${p.viewport.join('x').padEnd(9)} fps~${String(p.fps).padEnd(5)} med=${p.medianMs}ms calls=${p.drawCalls}`);
  console.log('\nSoak:');
  console.log(`  duration ${results.stability.durationSec}s, iterations ${s.soak.iterations}, heap ${s.soak.heapUsedMB.baseline} → ${s.soak.heapUsedMB.final} MB (delta ${s.soak.heapUsedMB.delta} MB, slope ${s.soak.heapUsedMB.slopeMBPerMin} MB/min, peak ${s.soak.heapUsedMB.peak})`);
  console.log(`  geometries ${s.soak.geometries.baseline} → ${s.soak.geometries.final} (delta ${s.soak.geometries.delta}), textures ${s.soak.textures.baseline} → ${s.soak.textures.final} (delta ${s.soak.textures.delta})`);
  console.log(`  scene objects delta: ${JSON.stringify(s.soak.sceneObjects)}`);
  if (s.soakFrames) console.log(`  frames: ${s.soakFrames.intervals} intervals, fps~${s.soakFrames.fpsEstimated}, median ${s.soakFrames.frameMs.median}ms, p95 ${s.soakFrames.frameMs.p95}ms, worst ${s.soakFrames.frameMs.worst}ms, >33ms ${s.soakFrames.longFrames.gt33ms}, >100ms ${s.soakFrames.longFrames.gt100ms}, >500ms ${s.soakFrames.longFrames.gt500ms}`);
  const spikes = (results.stability.topSpikeFrames || []).slice(0, 5);
  if (spikes.length) {
    console.log('  worst soak frames:');
    for (const sp of spikes) {
      console.log(`    t=${sp.tSec}s ${sp.dtMs}ms last=${sp.lastPhase ?? '?'} (+${sp.sincePhaseMs}ms) near=[${(sp.phasesNearby || []).slice(-3).join(', ')}]`);
    }
  }
  console.log('\nScene inventory (static):', JSON.stringify(s.sceneInventory));
  console.log('Errors:', JSON.stringify(s.errors));
  console.log(line + '\n');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  log(`URL ${BASE_URL} | sample config ${JSON.stringify(SAMPLE)}`);
  const sink = { pageErrors: [], consoleErrors: [], consoleWarnings: [], failedRequests: [], badResponses: [] };
  const results = {
    meta: {
      generatedAt: new Date().toISOString(),
      url: BASE_URL,
      script: 'scripts/qa-perf.mjs',
      sampleConfig: SAMPLE,
      viewport: VIEWPORT,
      nodeVersion: process.version,
      platform: `${process.platform} ${process.arch}`,
      cpuModel: (await import('node:os')).cpus()?.[0]?.model ?? 'unknown',
      cpuCount: (await import('node:os')).cpus()?.length ?? null,
      totalMemGB: Math.round(((await import('node:os')).totalmem() / 1024 ** 3) * 10) / 10,
      launchArgs: LAUNCH_ARGS,
    },
    environment: null,
    boot: null,
    sceneInventory: null,
    scenes: { title: null, districts: null, activity: null, menus: null },
    quality: null,
    resolutionScaling: null,
    stability: null,
    errors: sink,
    summary: null,
  };

  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true, args: LAUNCH_ARGS });
    log(`Chrome ${browser.version()} launched`);

    const { context, page, boot } = await bootAndMeasure(browser, sink);
    results.boot = boot;
    log(
      `ready: cold ${boot.cold.readyWallMs} ms wall (page ${boot.cold.readyAtPageMs} ms), warm reload ${boot.warm.readyWallMs} ms wall; ` +
        `resources ${boot.cold.resources.count} / ${(boot.cold.resources.encodedBytesTotal / 1024).toFixed(0)} KiB`,
    );

    const env = await captureEnvironment(page, browser);
    results.environment = env;
    log(`GPU renderer: ${env.gpu?.renderer || 'unknown'} | DPR ${env.dpr} | heapApi=${env.heapApi} gc=${env.gcAvailable}`);

    await installHelpers(page);
    await page.waitForTimeout(600);
    results.sceneInventory = await collectSceneInventory(page);
    log(`inventory: ${results.sceneInventory.whole.meshes} meshes, ${results.sceneInventory.whole.instancedMeshes} instanced, ${results.sceneInventory.whole.shadowCasters} shadow casters, ${results.sceneInventory.whole.uniqueTextures} scene textures, ${results.sceneInventory.lights.length} lights`);

    // --- Title --------------------------------------------------------------
    results.scenes.title = await runTitle(page);
    log(`title fps~${results.scenes.title.sample.fpsEstimated.toFixed(1)} median=${results.scenes.title.sample.frameMs.median}ms p95=${results.scenes.title.sample.frameMs.p95}ms calls=${results.scenes.title.sample.drawCalls?.median}`);

    // --- Districts at spawn ---------------------------------------------------
    results.scenes.districts = await runDistricts(page);

    // --- Activity / VFX scenes ------------------------------------------------
    results.scenes.activity = await runActivities(page);

    // --- Menus ---------------------------------------------------------------
    results.scenes.menus = await runMenus(page);
    log(`menus sampled; toggles errors=${results.scenes.menus.settingsToggles.errors.length}`);

    // --- Quality presets (plaza, DPR 1) ---------------------------------------
    results.quality = { presets: null, restored: null, dpr2: null };
    const qp = await runQualityPresets(page);
    results.quality.presets = qp.presets;
    results.quality.restored = qp.restored;

    // --- Resolution scaling (plaza, high) -------------------------------------
    results.resolutionScaling = await runResolutionScaling(page);

    // --- Stability soak -------------------------------------------------------
    log(`starting ${SAMPLE.soakSeconds}s stability soak…`);
    results.stability = await runSoak(page, SAMPLE.soakSeconds);
    log(
      `soak done: ${results.stability.durationSec}s, heap ${results.stability.summary.heapUsedMB.baseline}→${results.stability.summary.heapUsedMB.final} MB, ` +
        `geo Δ${results.stability.summary.geometries.delta}, tex Δ${results.stability.summary.textures.delta}`,
    );

    const finalStateErrors = await collectStateErrors(page);
    sink.stateErrorsFinal = finalStateErrors;

    await context.close();

    // --- DPR 2 verification in a fresh context --------------------------------
    results.quality.dpr2 = await runDprVerification(browser, sink);
    log(`DPR 2 verification ok=${results.quality.dpr2.ok}`);

    await browser.close();
    browser = null;

    results.summary = buildSummary(results);
    fs.writeFileSync(OUT_JSON, JSON.stringify(results, null, 2), 'utf8');
    printReport(results);
    log(`wrote ${path.relative(ROOT, OUT_JSON)} (${(fs.statSync(OUT_JSON).size / 1024).toFixed(0)} KiB)`);
    const shots = fs.readdirSync(OUT_DIR).filter((f) => f.endsWith('.png')).sort();
    log(`screenshots in test-results/perf: ${shots.join(', ')}`);
  } catch (err) {
    if (browser) {
      try {
        await browser.close();
      } catch {
        /* ignore */
      }
    }
    console.error('[qa-perf] FAILED:', err);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[qa-perf] fatal:', err);
  process.exitCode = 1;
});
