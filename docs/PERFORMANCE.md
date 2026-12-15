# GRIPTAPE — Performance & Stability Report (QA)

Measured: 2026-12-15 (run at 03:32 UTC) against the production preview at `http://127.0.0.1:4173` (serves `dist/`).
No game code or tuning was changed during this QA pass — this document records findings and prioritized recommendations only.

| Artefact | Path |
|---|---|
| Browser perf/stability harness | `scripts/qa-perf.mjs` |
| Raw browser results (this report) | `test-results/perf/perf-results.json` |
| CPU/simulation micro-benchmarks | `tests/qa-performance.test.ts` → `test-results/perf/cpu-bench.json` |
| Screenshots (title, 5 districts, 5 menus, 4 quality presets) | `test-results/perf/*.png` |

Reproduce:

```powershell
# Browser harness (default preview URL, or pass a URL / PLAYWRIGHT_BASE_URL)
node scripts/qa-perf.mjs
node scripts/qa-perf.mjs http://127.0.0.1:4173

# CPU micro-benchmarks (Node, ~1.1 s)
npx vitest run tests/qa-performance.test.ts --reporter=verbose

# Optional harness knobs
$env:QA_ANGLE='swiftshader'       # force CPU SwiftShader (--use-angle=swiftshader)
$env:QA_SOAK_SECONDS='50'; $env:QA_TITLE_MS='4000'; $env:QA_DISTRICT_MS='4000'
$env:QA_ACTIVITY_MS='4000'; $env:QA_MENU_MS='2500'; $env:QA_QUALITY_MS='3000'; $env:QA_RESOLUTION_MS='2500'
```

---

## 1. TL;DR

- **Simulation CPU is cheap.** In Node, the full `SkateController` on the real assembled world + Rapier stays at **0.023–0.050 ms/step average** and **0.044–0.110 ms/step p95** across idle, pushing/carving, air tricks and a 30 s busy worst case (budgets: <0.5 ms avg, <1.5 ms worst p95). Worst-case p95 is **0.057 ms**.
- **Rendering is the bottleneck, and draw-call submission + shadow pass are the main offenders.** Plaza at high issues **1,181 draw calls** (budget <900, ideally <500) versus 508 in Tidewater Skatepark. Turning shadows off (`low`) drops plaza to **741 calls / 65.6k triangles** — the sun shadow pass alone adds ~**440 calls (+59%)** and ~**+64.8k triangles** at the plaza spawn.
- **13 real-time PointLights** live in the world (3/2/3/3/2 per district) alongside the sun, hemisphere and ambient lights. All 13 are evaluated in every `MeshStandardMaterial` fragment (427 standard materials in the scene), even in other districts.
- **Footprint is large but bounded:** 1,544 meshes + 151 InstancedMeshes (3,351 instances), 1,067 unique geometries, 556 unique materials, 330 scene textures (≈**232 MB** raw RGBA estimate), 920 shadow casters, 152k static triangles across 5 districts + connectors. Static triangles are far under the 1.2M budget; **per-district mesh counts exceed the ~200-mesh guideline in 4 of 5 districts** (park 144 is the only one under it).
- **Quality presets switch live without errors.** Plaza spawn at DPR 1: low **26.0 fps** / 741 calls → medium **21.4** / 1,105 → high **21.4** / 1,181 → ultra **18.2** / 1,301. DPR 2 context confirmed pixel-ratio caps 1 / 1.25 / 1.5 / 2 and shadow maps 512(off) / 1024 / 2048 / 4096.
- **No leaks or errors found.** 51.4 s soak (17 iterations: 17 district teleports, 17 challenge starts/cancels, 17 replays, 18 quality switches, 154 setting changes, 4 markers): JS heap **45.4 → 45.4 MB** (peak 47.9), `geometries` 1086 → 1086, `textures` 307 → 307, scene-graph deltas all **0**, **0** page/console/state errors, 0 failed requests. Growth seen *before* warm-up is one-time lazy GPU upload (title 499 geo / 133 tex → 1,086 / 307 after all districts, VFX and 17 challenges have been shown).
- **Biggest stability annoyance: quality switching hitches.** Worst soak frame **418.1 ms** landed exactly on the `quality-high` switch (a second run's worst frame was **521.1 ms**, also on `quality-high`). Replay enter/exit/camera transitions produce the next-largest cluster (~127–146 ms). `Game.applyQuality` marks every mesh material `needsUpdate` and reallocates the shadow map.
- **Environment caveat (important):** contrary to the task brief, headless Chrome launched with the project's Playwright flags on this machine did **not** use SwiftShader — `UNMASKED_RENDERER_WEBGL` reported **`ANGLE (Intel, Intel(R) UHD Graphics (0x0000A78B) Direct3D11 vs_5_0 ps_5_0, D3D11)`** (hardware iGPU path). Forcing `--use-angle=swiftshader` switches to SwiftShader and drops the title screen from ~11.8 fps to **~1.0 fps (721 ms/frame)**. See §3 for both measurements and why absolute FPS here is still not representative of mainstream hardware.

---

## 2. Test environment

| Item | Value |
|---|---|
| Host CPU / RAM | Intel Core i7-14650HX (24 logical CPUs), 63.7 GB total (Node `os`), Windows x64 |
| Node.js | v26.8.1 |
| Browser | System Chrome **158.0.8127.109** (`HeadlessChrome/158.0.0.0`), headless |
| Launch flags | `--enable-webgl --ignore-gpu-blocklist --enable-unsafe-swiftshader --use-gl=angle --autoplay-policy=no-user-gesture-required --enable-precise-memory-info --js-flags=--expose-gc` |
| WebGL renderer (actual, default launch) | **ANGLE (Intel, Intel(R) UHD Graphics (0x0000A78B) Direct3D11 vs_5_0 ps_5_0, D3D11)** — WebGL 2.0 / GLSL ES 3.00 |
| Forced SwiftShader probe (`--use-angle=swiftshader`) | ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver) |
| Viewport / DPR | 1440×900, `devicePixelRatio` 1 (a separate fresh context at `deviceScaleFactor: 2` was used only for the DPR cap check) |
| Quality | `high` (default), live-switched to `low`/`medium`/`ultra` in the quality section and during soak |
| Game build | Production preview `http://127.0.0.1:4173` (`dist/`), 2 resources: JS 2,072,425 B + CSS 19,633 B (2.0 MiB encoded) |
| Frame sampling | `requestAnimationFrame` intervals inside the page, 2 warm-up intervals discarded, 4.0 s per scene (2.5 s menus, 3.0 s quality, 2.5 s resolution), 3–5 frames + ~1.1–1.4 s settle after every transition |
| Soak | 51.4 s, `window.gc()` forced before every retention sample and before the baseline |

### 2.1 SwiftShader vs. hardware headless probe

A side-by-side probe at the title screen with identical flags except `--use-angle=swiftshader`:

| Launch | Renderer string | Boot to ready | Title rAF median | Title FPS |
|---|---|---|---|---|
| Project flags (default) | ANGLE Intel UHD Graphics, D3D11 | 3.4 s | 78.8 ms | ~11.8 |
| + `--use-angle=swiftshader` | ANGLE SwiftShader (Subzero), Vulkan | 13.9 s | 720.9 ms | ~1.0 |

Both paths are CPU/GPU-configuration-bound in headless. The default path is **hardware-accelerated on an integrated Intel GPU**, not SwiftShader. Even so, absolute FPS in this report should be treated as **a lower bound / relative signal**: it is a headless iGPU on a **shared machine** (other Chrome/Node processes were active during the runs), and run-to-run variance was significant.

### 2.2 Run-to-run variance (shared machine)

Three complete default harness runs produced (title / district / quality high at plaza):

| Scene | Run A | Run B | Run C (canonical, in JSON) |
|---|---|---|---|
| Title FPS | 19.9 | 24.2 | 12.0 |
| Plz / Park / Ind / Dtn / Wtr FPS | 17.9 / 22.1 / 18.6 / 19.5 / 17.4 | 20.1 / 27.2 / 23.8 / 28.1 / 21.1 | 22.5 / 28.9 / 22.6 / 26.4 / 18.5 |
| Quality high FPS (plaza) | 11.3 | 19.5 | 21.4 |
| Boot cold (ready) | 2678 ms | 2887 ms | 2240 ms |

Draw calls, triangles, geometry/texture counts, scene inventory and CPU micro-benchmarks are deterministic; **FPS/frame-time numbers move with background load**. The canonical numbers below are from Run C (`perf-results.json`); where a specific sample was visibly depressed by transient load (e.g., the title sample in Run C, the resolution-scaling points after the long quality section), a cross-check is noted.

---

## 3. Boot & load time

| Metric (Run C) | Value |
|---|---|
| Cold boot `ready` (wall clock, navigation → `__GRIPTAPE__.ready`) | **2,240 ms** (in-page 2,235 ms) |
| Navigation timing | responseEnd 313 ms · DOMContentLoaded 884 ms · load 930 ms |
| Warm reload `ready` (same context) | 8,526 ms in Run C (outlier under load; other runs: 2,048 ms and 6,623 ms) |
| Cold-boot range across full runs | 2,240–2,887 ms (a first pilot before caches were warm: 4.2 s and 10.5 s) |
| Resources | 2 files, 2,092,058 encoded bytes: `index-*.js` 2,072,425 B (136 ms), `index-*.css` 19,633 B |
| Forced SwiftShader boot | 13.9 s |

The gap between `load` (~0.9 s) and `ready` (~2.2 s) is game init: Rapier WASM instantiate + world build + collider registration + first shader/texture setup. In Node the CPU-side pieces are small (see §7: world build 105 ms cold / 47 ms warm, Rapier cold init 52 ms + colliders 17 ms + first-query sync 69 ms) — in the browser the remainder is dominated by JS parse/compile of the 2.07 MB bundle, procedural canvas texture/material creation and initial GPU uploads.

---

## 4. Scene inventory & budget comparison

Budgets from `docs/ARCHITECTURE.md` (1080p high): **draw calls < 900 target (ideally < 500), triangles < 1.2 M, sun shadow map ≤ 2048 on high, each district < ~200 meshes**.

### 4.1 Whole scene (static scene-graph walk)

| Metric | Count |
|---|---|
| Scene nodes | 1,847 |
| Meshes (non-instanced) | 1,544 |
| InstancedMeshes / instances | 151 / 3,351 |
| Points / Lines | 4 / 17 |
| Groups / invisible nodes | 101 / 39 |
| Lights | 16 (Sun, Hemisphere, Ambient + **13 PointLights**) |
| Shadow casters / receivers (mesh objects) | **957** / 1,005 |
| Material slots / unique materials | 1,695 / **556** (427 `MeshStandardMaterial`, 128 `MeshBasicMaterial`, 1 `ShaderMaterial`) |
| Transparent / double-sided meshes | 184 / 257 |
| Unique geometries | 1,067 (6,314 mesh references; 12-tri box reused by 548 objects) |
| Unique textures referenced by materials | **330** (raw RGBA estimate **231.7 MB**; 324 materials carry a `map`) |
| Static triangles (all geometry, instanced × count) | **152,284** |

### 4.2 Per district / world group

| Group | Meshes | Instanced (instances) | Shadow casters | Static tris | Unique geos | Unique mats | Unique tex | Lights | Transparent meshes |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `world:connectors` | 149 | 5 (65) | 89 | 7,302 | 98 | 22 | 19 | 0 | 0 |
| `district:plaza` | **220** | 42 (644) | 132 | 20,540 | 208 | 105 | 105 | 3 | 16 |
| `district:park` | 123 | 21 (371) | 70 | 16,019 | 144 | 73 | 58 | 2 | 16 |
| `district:industrial` | **254** | 30 (1,074) | 220 | 20,844 | 67 | 65 | 63 | 3 | 20 |
| `district:downtown` | **322** | 34 (420) | 224 | 20,160 | 326 | 110 | 102 | 3 | 8 |
| `district:waterfront` | **321** | 18 (769) | 185 | 18,029 | 192 | 130 | 70 | 2 | 12 |
| **World total** | **1,389** | **150 (3,343)** | **920** | **102,894** | **1,030** | **426** | **322** | **13** | **72** |

Other scene groups: `challenge-markers` 96 meshes / 6 geometries / **96 unique materials** / 22,752 tris; `playerRig` 42 meshes + 1 instanced (8) / 37 casters / 23,022 tris / 29 geometries / 17 materials / 8 textures; `effects` 16 meshes / 1 geometry / 16 materials / 1,408 tris; `SkyDome` 2,208 tris; `Gulls` 1 Points; `physics-debug-lines` 1 LineSegments.

**Budget verdict:** triangles are 8–14× below the 1.2M budget everywhere (static 152k; worst frame 135k rendered). Mesh counts blow the ~200/district guideline in plaza, industrial, downtown and waterfront (total renderable world objects 1,539). Draw calls exceed the 900 target at the plaza spawn/title and while cruising in plaza (up to 1,281 in a single frame; 1,539 seen during the soak in industrial after challenges/warm-up).

### 4.3 Named mesh hotspots (by object-name prefix, top 8)

| District | Named / unnamed meshes | Largest groups (meshes / instanced / casters / tris) |
|---|---|---|
| plaza | 261 / 1 | `plaza:stairs5` 25m+1i (17c, 928t), `plaza:rail` 15m (7c, 584t), `plaza:ledge` 12m (6c), `plaza:stairs3` 9m+1i (8c), `gate:south` 6m (2c, 640t), `gate:north` 6m (2c, 640t), `kiosk:details` 27 objects overall (27m, 13c, 916t) |
| park | 144 / 0 | `park:group-entry` 29m (9c), `park:group-street` 19m+2i (17c), `park:group-transitions` 20m+2i (14c), `park:rail-posts` 3 instanced meshes × 32 instances (only 3 draw calls for 32 posts) |
| industrial | 276 / 8 | `dock:a` 13m (13c), `prop:forklift` 11m (11c), `label:container` 10m (0c), `bldg:77` 7m+1i, `crane:leg` 8m (8c), `rail:rail` 7m (7c, 280t), `brick:catwalk` 6m (6c) |
| downtown | 232 / **124** | `downtown:stairs8` 16m+1i (16c), `downtown:parking-coping` 15m (10c), `downtown:stairs4` 12m+1i (12c), `downtown:walk` 10m (10c), `downtown:bldg` 8m (8c), 92 unnamed meshes + 32 instanced (42c, 16,106t) |
| waterfront | 189 / **150** | 150 unnamed meshes (81c, 3,845t) + 0 instanced, `waterfront:arcade` 7m (5c), `waterfront:kinked-rail` 6m (6c, 400t), `waterfront:downhill-rail` 6m (6c, 400t), `waterfront:arch` 5m, `waterfront:planter` 5m, `waterfront:pier` 5m |

The park is the only district that groups its build into a handful of parent groups and instances repeated rail posts; the other four are largely flat lists of individual objects (233–356 direct children with meshes in plaza/industrial/downtown/waterfront), which is why their draw-call counts are high while the park sits at 508 calls.

---

## 5. Browser frame-time results (Run C, default 1440×900, DPR 1, quality high)

`fps~` = intervals ÷ sampled wall time (rAF timestamps). `calls`/`tris` are medians of the per-frame `getState()` values. Long-frame threshold is 33.3 ms (PerformanceMonitor uses 28 ms; both are reported in the JSON).

### 5.1 Title & district spawns (4 s each)

| Scene | fps~ | median | p95 | p99 | worst | frames | >50 ms | calls (med) | tris (med) | geo / tex after |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| title | 12.04* | 84.7 | 140.6 | 170.3 | 187.8 | 49 | 43 | 930 (919–947) | 83,618 | 712 / 177 |
| district plaza (spawn) | 22.49 | 42.5 | 54.45 | 60.2 | 109.0 | 91 | 8 | **1,181** | 130,390 | 821 / 190 |
| district park | 28.88 | 36.2 | 42.6 | 48.6 | 102.9 | 116 | 1 | 508 | 83,553 | 828 / 197 |
| district industrial | 22.59 | 42.4 | 54.6 | 63.7 | 91.1 | 91 | 9 | 762 | 100,666 | 899 / 225 |
| district downtown | 26.43 | 36.4 | 48.6 | 60.4 | 78.8 | 106 | 5 | 785 | 87,784 | 899 / 225 |
| district waterfront | 18.45 | 54.5 | 63.25 | 84.2 | 115.1 | 74 | 51 | 799 | 96,397 | 1,009 / 261 |

\* The title sample ran ~4 s after a heavily delayed warm reload in Run C and was transiently slow. In Runs A/B it was 19.9 / 24.2 fps with median 48.5 / 42.4 ms and p95 78.7 / 53.4 ms. Expect title ≈ plaza-ish cost (~930 calls / 84k tris).

Observations: park is fastest despite 27k more triangles than title because it issues 508 calls (instancing + grouping). Waterfront's 18.5 fps comes with only 799 calls / 96k tris — its view is more fill-rate heavy (boardwalk/ocean/buildings) and it was sampled after 4 districts had allocated all geometry. Plaza is draw-call-bound at 1,181 calls. Geometry/texture counts rising per district (`geo` 821 → 828 → 899 → 899 → 1,009; `tex` 190 → 197 → 225 → 225 → 261) are **lazy first-use GPU uploads**, not leaks (see §8).

### 5.2 Activity / VFX scenes (4 s each, plaza, high)

| Scene | fps~ | median | p95 | p99 | worst | calls (range) | tris (med) | FX pools visible (frames / 97 or 86) | Activity evidence |
|---|---:|---:|---:|---:|---:|---|---:|---|---|
| cruise (push + carve) | 21.22 | 42.5 | 87.45 | 139.8 | 175.7 | 1,178.5 (1,057–1,259) | 131,860 | 86 frames: `fx-dust` 59 (68.6%) | 7 steer reversals, speed avg 6.31 / max 9.67 m/s, ground 83 / air 3 |
| air tricks (7 deterministic cycles) | 24.22 | 42.2 | 92.2 | 121.6 | 133.3 | 966 (942–987) | 102,836 | 97 frames: `fx-dust` 97, `fx-glow` 62 (100%) | 7 cycles, **11 tricks landed**, 7 clean landings, 0 bails |
| grind VFX (`plaza:plaza:rail:north-terrace`, 19 m) | 24.08 | 42.4 | 48.5 | 68.0 | 103.2 | 774 (766–777) | 93,164 | 97 frames: `fx-sparks` 65, `fx-glow` 18, `fx-dust` 17 (84.5%) | modes: grind 68, bail 27, ground 2; 2 entries (re-entered after stalling at rail end) |

The pooled VFX add **no draw calls** to the plaza count — in fact air tricks (966) and grind (774) are lower than the plaza spawn view because the camera faces different parts of the city. Particle pools are Points objects with preallocated buffers (16 effect meshes / 1 geometry total). Cruising on plaza shows the highest sustained draw calls (**up to 1,259–1,281**), 30–40% above the 900 budget.

### 5.3 Menus (2.5 s each, paused in plaza; the 3D scene keeps rendering behind the DOM UI, 1,181 calls)

| Menu | fps~ | median ms | p95 ms | worst ms | frames |
|---|---:|---:|---:|---:|---:|
| pause | 21.58 | 48.3 | 54.53 | 60.4 | 54 |
| settings | 22.01 | 48.25 | 48.6 | 48.8 | 56 |
| challenges | 22.33 | 42.5 | 54.6 | 54.7 | 56 |
| customize | 22.51 | 42.5 | 54.52 | 54.6 | 57 |
| controls | 23.18 | 42.45 | 49.57 | 61.3 | 58 |

Menus cost the same as gameplay at the plaza spawn (DOM UI/compositing overhead is hidden behind the GPU-bound 3D frame on this setup). Live non-quality setting toggles (`showFps`, `motionIntensity`, `cameraRoll`, `invertY`, `units`, `uiScale`) applied, persisted to `griptape:settings:v1`, and restored with **0 errors**.

---

## 6. Quality presets, DPR and resolution scaling

### 6.1 Quality presets (plaza spawn, DPR 1, 3 s each, 1.4 s + 5 frames settle after each switch)

| Preset | fps~ | median ms | p95 ms | worst ms | draw calls | triangles | Sun shadows | Shadow map (allocated dims) | Shadow cam half-extent | Fog near/far | geo / tex tracked |
|---|---:|---:|---:|---:|---:|---:|---|---|---|---|---|
| low | **26.03** | 36.4 | 42.5 | 72.8 | **741** | 65,632 | **off** (`castShadow=false`, no shadow map) | 512 requested, none allocated | 26 | 60 / 300 | 1,032 / 277 |
| medium | 21.37 | 48.4 | 54.6 | 115.1 | 1,105 | 128,026 | on | 1024×1024 | 38 | 70 / 340 | 1,032 / 279 |
| high (default) | 21.37 | 42.5 | 54.58 | 109.1 | **1,181** | 130,390 | on | 2048×2048 | 48 | 85 / 380 | 1,032 / 279 |
| ultra | **18.23** | 54.5 | 60.63 | 115.2 | **1,301** | 134,996 | on | 4096×4096 | 64 | 95 / 420 | 1,032 / 279 |

- Live switching via `setSetting('quality', …)` worked in both directions with **0 page/console/state errors**; returning to `high` restored 1,181 calls, 1,032 geos, 279 textures, 2048×2048 shadow map.
- **Shadow toggle cost is the dominant quality lever at plaza:** `low` removes 440 draw calls (−37%) and 64.8k triangles (−50%) vs `high`, giving +22% fps under a GPU/CPU-bound iGPU path. `medium` keeps 94% of `high`'s draw calls (shadows still on) and lands at the same fps.
- `ultra` adds +120 calls, +4.6k tris, a 4096² shadow map (4× the texels of high), a 3rd cloud layer and 1.35× particles for about −15% fps vs high — expensive for its delta on this hardware.
- At DPR 1 the pixel-ratio cap never binds (`min(1, cap) = 1` for all four presets; canvas buffer stayed 1440×900). Pixel-ratio differences only appear on HiDPI displays.

### 6.2 DPR 2 verification (fresh context, 1440×900 CSS, `deviceScaleFactor: 2`)

| Preset | Canvas buffer | Effective pixel ratio | Shadow map | `castShadow` |
|---|---|---:|---:|---|
| low | 1440×900 | **1.0** | 512 (off) | false |
| medium | 1800×1125 | **1.25** | 1024 | true |
| high | 2160×1350 | **1.5** | 2048 | true |
| ultra | 2880×1800 | **2.0** | 4096 | true |

All presets reported 0 errors. `pixelRatioCap` and `shadowMapSize` behave exactly as `QUALITY_PRESETS` specifies (1 / 1.25 / 1.5 / 2 and 512 / 1024 / 2048 / 4096).

### 6.3 Resolution scaling (plaza spawn, high, 1181 calls unless noted)

| Viewport | Pixels | Harness fps~ (median ms) | Fresh-session probe fps~ (median ms) |
|---|---:|---|---|
| 1440×900 | 1,296,000 | 12.61 (78.8) * | 21.0 / 21.7 / 22.1 (47.7 / 46.0 / 45.2) |
| 960×600 | 576,000 | 18.86 (54.45) * | 36.3 (27.6) |
| 640×400 | 256,000 | 46.93 (18.2, p95 36.4) | 54.4 (18.4) |
| 320×200 | 64,000 | 76.33 (12.2, p95 18.3; 1,147 calls at 320×200) | 78.2 (12.8) |

\* In the main harness, resolution scaling runs after ~100 s of continuous rendering (including four quality switches); the two largest sizes were depressed in every full run, while the small sizes matched the probe. A dedicated 30 s fresh-browser probe (A/B/C repeated 1440×900, plus 960/640/320) reproduced ~21–22 fps at 1440×900 and 36 fps at 960×600, so the harness's 1440/960 points are influenced by transient load or GPU power state late in the session. The **shape** is consistent in both: cutting pixel count ~20× raises throughput from ~21 fps to ~78 fps, and at ≤640×400 the frame time flattens near ~12–18 ms — i.e. a large GPU fill-rate component at high resolutions plus a CPU/driver submission floor (≈1,181 draw calls, 13 point lights, ~700–900 ms equivalent CPU work per second) that caps headroom even at tiny resolutions.

**GPU-bound vs CPU/simulation findings:**
- Simulation CPU is negligible (≤0.11 ms/step p95; 2 substeps per 60 Hz frame ≈ 0.2 ms).
- Render submission (1181–1301 draw calls + shadow pass + 13 point lights + 556 materials) and fill-rate are the bottlenecks. Resolution scaling (fill-rate) changes throughput ~3.7× between 1440×900 and 320×200 in a fresh session, while draw calls do not change — pixel shading dominates at large sizes. At the same time, the ~12–18 ms floor at 320×200 with 1147–1181 calls shows draw-call/submission overhead is the hard ceiling once resolution is reduced.

---

## 7. CPU & simulation micro-benchmarks (Vitest, Node)

`tests/qa-performance.test.ts` builds the real world + Rapier physics + `SkateController`, warms JIT with 3 s of push/carve, then times `controller.step(fixedDt, …)` over 1,200–3,600 fixed 120 Hz steps per scenario (input snapshot creation and resets are outside the timed region). Output: `test-results/perf/cpu-bench.json`.

### 7.1 World build & physics boot (Node)

| Step | Cold (first in worker) | Warm (second instance) | Budget |
|---|---:|---:|---:|
| `buildWorld()` | **105.03 ms** | 46.59 ms | < 3,000 ms |
| Rapier `init()` | **51.85 ms** (includes WASM instantiation) | 0.15 ms | < 5,000 ms |
| `addColliders()` — 681 colliders | **17.01 ms** | 6.39 ms | < 1,500 ms |
| First `raycast()` (triggers one-time Rapier query-pipeline/`world.step()` sync) | **69.32 ms** | 2.68 ms | < 1,500 ms |

World content: 5 districts, 681 colliders, 145 grind targets, 27 spawns, 209 obstacles, 29 landmarks.

### 7.2 Controller step timings (120 Hz, main spawn, real world + grinds)

| Scenario | Sim time / steps | avg ms/step | median | p95 | p99 | max | Modes seen | Events / sanity |
|---|---|---:|---:|---:|---:|---:|---|---|
| idle | 10 s / 1,200 | **0.038** | 0.036 | 0.075 | 0.117 | 0.346 | ground 1,200 | parked, speed 0 |
| pushing / carving | 20 s / 2,400 | **0.050** | 0.039 | 0.110 | 0.175 | 1.270 | ground 2,400 | 46 pushes, 82.65 m, max speed 10.83 m/s |
| air tricks (flips/grab/land cycles) | 20 s / 2,400 | **0.023** | 0.016 | 0.044 | 0.079 | 0.544 | ground 2,112, air 288 | 4 jumps/lands, 8 trick completions, max speed 7.47 m/s |
| worst-case busy combo input | 30 s / 3,600 | **0.030** | 0.024 | **0.057** | 0.130 | 1.232 | ground 1,336, air 750, bail 1,305, manual 90, grind 119 | 16 tricks, 14 landings, 9 bails + recoveries, 8 slides, 3 manuals, 1 grind, 11 jumps |

All assertions pass with wide margins: typical averages 0.023–0.050 ms vs the 0.5 ms budget (10–20× headroom); worst p95 0.057 ms vs 1.5 ms (26× headroom). Occasional single-step maxima (~0.5–1.3 ms) are cold/JIT/GC noise; p99 stays ≤0.18 ms. **No simulation optimization is warranted for frame rate.**

Replay-buffer/snapshot memory was **not measured**: the rolling 24 s replay buffer is owned privately by `Game`/`ReplaySystem` and is not exposed to the Node test; in the browser soak, retained heap stayed flat while 17 replays were recorded and played back, so per-replay retained growth was not detectable above noise at the MB resolution of `performance.memory`.

---

## 8. Stability & memory soak (51.4 s, Run C)

Method: after a warm-up pass that exercises every soak action once (17 available challenges started/cancelled, push/carve, trick + landing VFX, replay, marker, quality low↔high, pause/resume) so lazily uploaded GPU resources exist, forced GC establishes the baseline. Then 17 iterations of: teleport district (rotating 5) → push/carve via `advance` → `startChallenge` + push → cancel → replay start/camera cycle/exit → 4 setting toggles ×2 + quality low↔high on even iterations → pause/resume (+ session marker every 3rd) → forced GC + sample. A continuous rAF recorder captured every frame interval plus action phase marks.

### 8.1 Actions completed

| Action | Count |
|---|---:|
| Iterations / district teleports / push-carve runs | 17 / 17 / 17 |
| Challenges started / skipped | 17 / 0 |
| Replays started / failed / camera cycles | 17 / 0 / 17 |
| Setting changes / quality switches (low→high pairs) | 154 / 18 (9 pairs) |
| Pause ↔ resume cycles | 17 |
| Session markers placed | 4 |

### 8.2 Leak / growth check (retained after forced GC)

| Metric | Baseline | Final | Delta | Peak / min | Notes |
|---|---:|---:|---:|---|---|
| JS heap used (MB) | 45.4 | 45.4 | **0.0** | 47.9 / 44.6 | first-3-iter avg 45.5 vs last-3 avg 45.8; OLS slope +0.81 MB/min is noise over 17 samples (peak at iter 12 was 47.9 then fell back to 45.4) |
| `renderer.info.memory.geometries` | 1,086 | 1,086 | **0** | 1,086 / 1,086 | constant at every one of the 17 samples |
| `renderer.info.memory.textures` | 307 | 307 | **0** | 307 / 307 | constant at every sample |
| Scene nodes / meshes / instanced meshes | 1,847 / 1,544 / 151 | same | **0** | — | full scene walk before and after soak |
| Unique geometries / materials / textures in scene graph | 1,067 / 556 / 330 | same | **0** | — | no object or material creation |
| Shadow casters | 957 | 957 | **0** | — | — |
| `getState().errors` | 0 | 0 | 0 | — | plus 0 page errors / 0 console errors / 0 failed requests / 0 bad HTTP responses across the whole run (main + DPR 2 contexts) |

Draw calls sampled after each iteration ranged 380–1,539 (median 769) depending on district/challenge camera and whether markers were visible — that is scene-content variation, not growth.

**Lazy uploads (not a leak, but visible in the counters before warm-up):** `geometries`/`textures` climb as content first becomes visible: title first load 499 / 133 → plaza free-skate 821 / 190 → park 828 / 197 → industrial 899 / 225 → waterfront 1,009 / 261 → after VFX/challenges/replay warm-up 1,086 / 307. Scene-graph object counts never change. Any future leak check must take its baseline **after** a warm-up pass that touches all districts, VFX pools and challenges, otherwise the growth is misread as a +20 geo / +9 tex leak (as happened in the first pilot soak).

### 8.3 Soak frame time & long-frame spikes

| Interval stat (1,036 intervals over 51.4 s) | Value |
|---|---:|
| Throughput | 20.17 fps |
| Mean / median | 49.59 / 48.4 ms |
| p95 / p99 / worst | 84.9 / 127.2 / **418.1 ms** |
| > 33.3 ms / > 50 ms / > 100 ms / > 250 ms / > 500 ms | 908 / 358 / 30 / 1 / 0 |

On this iGPU at ~20 fps, almost every frame is naturally >33 ms, so the >33 ms count is dominated by the baseline frame time; the meaningful stability signal is the >100 ms tail (30 frames, mostly replay/quality transitions).

Worst frames correlated with action phase marks (Run C):

| Time in soak | Frame | Last phase mark | Nearby phase marks |
|---:|---:|---|---|
| 14.37 s | **418.1 ms** | `quality-high` (−5 ms) | `quality-low` 0.45 s earlier, `replay-exit` 0.66 s earlier |
| 8.03 s | 151.5 ms | `quality-low` (+170 ms) | `replay-exit` 0.37 s, `replay-camera` 0.68 s earlier |
| 29.02 s | 145.5 ms | `replay-exit` (+5 ms) | `replay-start` 0.70 s, `replay-camera` 0.31 s earlier |
| 4.79 s | 139.4 ms | `replay-exit` (+154 ms) | `replay-start` 0.85 s, `replay-camera` 0.46 s earlier |
| 38.36 s | 139.4 ms | `quality-low` (+145 ms) | `replay-exit` 0.34 s earlier |
| 7.15 s | 139.3 ms | `replay-start` (+182 ms) | `challenge-cancel` 0.36 s earlier |
| 23.60 s | 139.3 ms | `replay-exit` (+615 ms) | `pause` 0.06 s earlier |

A previous full run showed the same pattern with a worst frame of **521.1 ms** at `quality-high`, 333.2 ms at `pause` right after `quality-low`/`quality-high`, and 145–194 ms around replay transitions. **Quality switching is the single biggest hitch source; replay enter/exit/camera is second.** Teleports, challenges, pause/resume and markers did not produce distinct spikes beyond this tail.

**Stability verdict:** no blocking bugs, no errors, no memory/GPU-resource leaks. The only notable stability defect is the 0.4–0.5 s hitch when changing quality preset during a live session (and a ~0.13–0.15 s hitch around replay start/exit/camera changes).

---

## 9. Identified optimization opportunities (prioritized, not implemented)

### P0 — highest impact

1. **Cut draw calls to <900 at high (target <500), starting with plaza.**
   *Evidence:* plaza spawn 1,181 calls (budget <900); cruising 1,057–1,281 calls; soak peak 1,539 calls; title 919–947; budget exceeded in 4 of 5 districts' mesh counts. `low` (shadows off) = 741 calls vs `high` = 1,181 → **~440 calls are sun-shadow-pass re-draws**. The park (508 calls, grouped + instanced rail posts) shows what grouping buys.
   *Opportunities:* (a) merge static geometry per material within each district (mesh builders emit 1,389 separate meshes over 1,067 geometries; shared 12-tri boxes are referenced by 548 / 304 / 212 / 208 separate objects); (b) instance repeated rails/posts/stairs/caps (`plaza:stairs5:rail:l:cap0` geometry used 128×, `post0` 96×, `bar` 76×, `fountain:basin-walls` 80× as discrete meshes); (c) trim shadow casters — 920 of 1,539 world objects cast shadows, including ground-level dressing; disabling `castShadow` on small/flat dressing alone could remove ~150–250 shadow-pass calls at plaza; (d) park-style grouping for the unnamed flat objects in downtown (124) and waterfront (150).

2. **Replace 13 always-on PointLights with a small district-local pool or baked/emissive accents.**
   *Evidence:* 13 point lights in the world (plaza 3, park 2, industrial 3, downtown 3, waterfront 2; intensities 5–42) plus sun/hemi/ambient = 16 lights; 427 `MeshStandardMaterial` materials in the scene. Three.js has no light culling: every standard-material fragment evaluates all 13 point lights regardless of district or distance, inflating fragment cost and per-frame light uniforms across every district and menu. Resolution scaling shows strong pixel-shading sensitivity (fill-rate ∼3.7× from 320×200 to 1440×900), and the 640/400 vs 320/200 plateau is where CPU/submission dominates.
   *Suggestion:* keep a fixed pool of ≤2–4 point lights re-positioned per active district (or toggle `visible` per district and accept one shader recompile on district change), or bake warm pool accents into emissive materials/labels.

3. **Eliminate the live quality-switch hitch (418–521 ms worst frames).**
   *Evidence:* worst soak frames land on `quality-high`/`quality-low` marks in both full runs; `Game.applyQuality` sets `m.needsUpdate = true` on every mesh material, reallocates the shadow map, and calls `onResize()`.
   *Suggestion:* only flag materials when the change actually alters their shader (shadow enable, fog, anisotropy); pre-compile both shadow on/off variants (`renderer.compileAsync`) during loading/menus; debounce the settings dropdown so dragging through presets doesn't recompile per option; avoid 4096 shadow maps on integrated GPUs (2048 is visually close at 64 m).

### P1 — medium impact

4. **Reduce texture footprint and upload cost (~232 MB raw RGBA estimate across 330 scene textures).**
   *Evidence:* 330 unique scene textures, 324 materials with maps; 9× 1024×1024, 44× 512×512, 49× 256×256, one 1792×1600 (10.9 MB), two 512×2048, many small procedural sign/label canvases (e.g., 128×64 … 768×266). First-time texture uploads raise `renderer.info.memory.textures` 133 → 307; high anisotropy 8 / ultra 16 increases sampling cost; 163 transparent materials / 184 transparent meshes add overdraw.
   *Suggestion:* atlas or consolidate small sign/label canvases, reuse textures across districts where identical, cap anisotropy at 4 on high (8 only ultra), review transparent meshes with `depthWrite:true`/large overlap, and consider a build-time texture compression/atlas pass if the asset pipeline allows it.

5. **Share the challenge-marker pool materials and shrink its footprint.**
   *Evidence:* `challenge-markers` has 96 meshes, 22,752 static triangles (15% of static scene triangles) and **96 unique `MeshBasicMaterial`s** (12 slots × 8) that are mostly empty; up to 12 visible slots × (8 meshes + 1 sprite) ≈ 108 draw calls when a checkpoint/collectible challenge shows all markers.
   *Suggestion:* one material per visual role with per-slot color/opacity (or instanced markers), fewer slots, and hide slots with `root.visible=false` (already done) — removes ~84 material/program objects and gives the renderer fewer state changes.

6. **Smooth replay transitions (~127–146 ms spikes) and lazy first-use uploads.**
   *Evidence:* replay start/camera/exit marks appear in 9 of the top 12 soak spikes (the other 3 are quality-low/high); geometry/texture counters jump at first district visit, first VFX use and first challenge markers (`pop` up to +38 geo / +35 tex while carving into new plaza views). Not leaks, but first-visit stutter on real hardware.
   *Suggestion:* warm all districts/VFX/challenge marker textures during the loading screen (`renderer.compileAsync`, `renderer.initTexture`, or an off-screen pre-render); reduce work done synchronously in `startReplay`/`exitReplay`/`replayCamera` (DOM timeline rebuilds, camera snap allocations) and defer non-critical UI updates a frame.

7. **Front-end boot payload (2.07 MB JS, ready ~2.2–2.9 s cold).**
   *Evidence:* `index-*.js` 2,072,425 B; cold ready 2,240–2,887 ms, of which ~1.3 s is after `load`. CPU-side world/physics init is only ~0.24 s cold in Node.
   *Suggestion:* split `three`/Rapier WASM into separately cacheable chunks (`manualChunks`) and lazy-load review/audio code; long-term caching for the hashed vendor chunks would make repeat loads closer to the DOMContentLoaded ~0.45–0.9 s.

### P2 — low impact / nice to have

8. **Quality preset tuning.** `ultra` costs ~15% fps vs `high` for +120 calls, +4.6k tris and a 4× larger shadow map; consider 3072 or keeping 2048 with the 64 m shadow distance. `medium` ≈ `high` fps at plaza because shadows stay enabled — if medium is meant to be a meaningful step for iGPUs, consider shadow map 1024 + shadowDistance 30 or fewer casters. Verify on real dGPU/iGPU hardware at 1080p; this headless run cannot validate the 60 fps budget.
9. **Reduce unnamed meshes / add debug names** in downtown (124) and waterfront (150) to make future profiling (`renderer.info` per-object debugging, Spector/PIX captures) attributable; name `PointLight` instances in downtown (currently all `PointLight`).
10. **Menu DOM cost** is invisible behind the 3D render here; no action needed unless real-GPU numbers show menus dropping frames (would need UI-layer profiling on real hardware).

---

## 10. Measurement limitations

- **Renderer:** default headless launch used the Intel UHD iGPU through ANGLE D3D11, not SwiftShader (see §2.1). Forced SwiftShader is ~10× slower still. Neither reflects a mainstream discrete GPU; treat FPS as relative/lower-bound. Real-hardware 1080p validation of the 60 FPS budget is still outstanding.
- **Shared machine / variance:** other browser/Node processes ran concurrently; title, quality-high and the late-session resolution points fluctuated between runs. Deterministic counters (draw calls, triangles, geometry/texture counts, scene inventory, CPU step timings) are stable across runs.
- **Sampling window:** 4 s per scene / 2.5–3 s per menu/quality yields 49–116 rAF intervals per scene at ~12–29 fps; p95s are indicative, not high-precision. The harness reports medians, p95, p99, worst and raw per-interval dts in `perf-results.json`.
- **Headless rAF pacing:** headless frame intervals are quantised (often ~6 ms, ~12 ms, ~18 ms, ~42–54 ms clusters), so sub-20 ms differences are not meaningful.
- **Observer effect:** each frame the sampler calls `getState()`, which builds HUD/menu-adjacent data structures (score clone, progression view). Its cost is small relative to 40–80 ms frames but non-zero; draw-call/triangle values are unaffected.
- **CPU benchmark scope:** Node/V8 timings cover `SkateController.step` only (plus separate one-shot world/physics timings); input snapshot creation, replay recording, scoring/challenges, DOM, audio and rendering are not part of the per-step number. Vitest runs in a single worker; background load can inflate individual maxima.
- **Memory:** `performance.memory` requires `--enable-precise-memory-info` (included) and is still approximate/GC-dependent; forced `window.gc()` (`--js-flags=--expose-gc`) is used before retention samples. GPU memory is inferred from `renderer.info.memory` counters and texture-dimension estimates, not measured driver memory.

---

## 11. Post-optimization addendum (orchestrator, 2026-12-15)

> The report above is the independent pre-optimization baseline. This addendum records the final shortened harness run on the repaired production build (`http://127.0.0.1:4173`) and separates deterministic counts from load-sensitive FPS.

### What was optimized after the baseline

- **Point-light pool:** only the active district's 2–3 accent `PointLight`s are visible; the other slots are pooled/dummy lights instead of all 13 lighting every `MeshStandardMaterial` fragment.
- **Shadow casters:** transparent, tiny and flat dressing no longer cast sun shadows (static inventory 920 → ~906 casters; the big win is per-heading culling, not the raw count).
- **Quality switching:** `Game.applyQuality` no longer flags every material for recompile unless shadows toggle; shadow-map size/pixel ratio changes apply directly. Quality switches still rebuild the shadow map when shadows change.
- **Earlier spot-check after these changes (lighter machine load):** plaza ~26.7, park ~38.5, industrial ~35.8, downtown ~40.4, waterfront ~36.9 FPS (short samples; raw JSON from that pass was lost when the temp perf directory was cleared).

### Final shortened harness run (kept in `test-results/perf/perf-results.json`)

Command (same harness, shortened windows so it can run alongside final verification):

```powershell
$env:QA_TITLE_MS='2000'; $env:QA_DISTRICT_MS='3000'; $env:QA_ACTIVITY_MS='2500';
$env:QA_MENU_MS='1500'; $env:QA_QUALITY_MS='2000'; $env:QA_RESOLUTION_MS='1500';
$env:QA_SOAK_SECONDS='20'; node scripts/qa-perf.mjs http://127.0.0.1:4173
```

Environment: Chrome 158 headless, 1440×900 DPR 1, ANGLE D3D11 on Intel UHD Graphics (same iGPU as baseline), 0 page/console errors, 0 failed requests/bad responses, state errors 0. **Load caveat:** cold ready wall time was **9.1 s** in this run vs 2.2–2.9 s in the baseline, i.e. the shared machine was heavily loaded while sampling, so absolute FPS is a lower bound and not comparable 1:1 with the earlier lighter-load spot check.

| Scene | FPS~ | median ms | p95 ms | draw calls | tris |
|---|---:|---:|---:|---:|---:|
| title | 16.3 | 54.6 | 103.0 | 915 | 83,200 |
| district plaza | 8.5 | 103.0 | 206.1 | 1211 | 133,985 |
| district park | 26.2 | 30.4 | 61.1 | 497 | 83,353 |
| district industrial | 17.9 | 54.6 | 84.9 | 760 | 100,962 |
| district downtown | 20.1 | 48.5 | 72.6 | 770 | 87,472 |
| district waterfront | 18.5 | 48.5 | 87.9 | 790 | 95,973 |
| activity cruise | 12.9 | 66.6 | 199.0 | 1038 | 125,880 |
| activity airTricks | 9.9 | 96.9 | 230.3 | 986 | 114,228 |
| activity grind | 6.5 | 187.8 | 296.9 | 789 | 97,224 |
| menu pause | 8.7 | 106.0 | 223.6 | 1224 | — |
| menu settings | 21.1 | 48.4 | 75.2 | 1224 | — |

Quality presets (plaza spawn, DPR 1): low 21.4 FPS / 768 calls / shadow off; medium 13.6 FPS / 1111 calls / 1024 shadow; high 18.8 FPS / 1211 calls / 2048 shadow; ultra 12.7 FPS / 1296 calls / 4096 shadow. Resolution scaling (high): 1440×900 16.3, 960×600 26.6, 640×400 36.2, 320×200 41.6 FPS — pixel/fragment cost still dominates, so lowering quality/resolution is the effective lever on iGPUs.

**Stability soak (21.5 s, 7 iterations):** heap 44.3 → 44.4 MB (Δ +0.1 MB, slope −1.27 MB/min, peak 45.1), geometries 1088 → 1088, textures 306 → 306, all scene object deltas 0, errors 0. Worst frames: 236 ms at challenge-cancel, 224/218 ms at replay-exit, 212 ms at pause after quality toggles. No leak, no crash, no softlock.

**Static inventory:** 1,854 nodes / 1,547 meshes / 152 instanced meshes (3,387 instances) / 1,070 unique geometries / 557 unique materials / 331 unique textures (~232 MB estimated raw RGBA) / ~152k triangles / 906 shadow casters. Plaza high remains ~1,211 draw calls (>900 budget), so the <900-call target is still open on integrated hardware; 60 FPS was not reached on the Intel UHD iGPU in either pass.

**CPU micro-benchmarks:** `npx vitest run tests/qa-performance.test.ts` — unchanged cheap fixed step (0.03–0.05 ms/step); `test-results/perf/cpu-bench.json` present. `test-results/perf/` also holds 15 screenshots and the full `perf-results.json` (274 KiB).

---

## OPERATION KICKFLIP performance note

- Expansion additions are bounded: 10 enemy archetypes with 12-15 meshes each and bosses 20-22 meshes, cap 48 actors; pooled combat VFX and 16 max destructibles per arena with instanced debris; environment garage/fortress evolve through toggled groups; Workbench creates its own WebGL context only while open and stops simulation while active; OperationVfx shares procedural DataTextures.
- Weapon models are 12-26 meshes / 552-2504 triangles each; only the active viewmodel and Workbench preview models are instantiated during play.
- Bundle size grew to ~7.00 MB JS minified (~2.35 MB gzip) and ~299 KB CSS minified (~50 KB gzip) due to catalog data (36 weapons + inline SVG thumbnails), 36 procedural model builders, 120 components, VFX/workbench/UI/audio systems. Vite prints the expected 2500 kB chunk advisory. No code-splitting was introduced; if cold-boot time matters on low-end machines, lazy-loading the Workbench/UI/catalog chunks is the first recommended optimization.
- Freedom Run builds its 32-segment skyway deck, guard walls, colliders and gates once per session (133 meshes/colliders + 32 gates, hidden unless active), reusing static colliders across laps. No new canonical 50 s performance harness run was captured after the expansion; the previous performance measurements and hardware caveats in this document still apply. Use the low/medium quality presets on integrated GPUs.
