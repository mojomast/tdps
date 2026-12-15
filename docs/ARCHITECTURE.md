# GRIPTAPE — Architecture

## Vision in one line
A first/third-person skateboarding game about speed, flow and creative lines in a golden-hour coastal city: easy to start, deep to master, readable at 60 FPS. Third-person uses a THPS-style follow camera; Xbox gamepads use a THPS layout with auto-roll.

## Stack
- **Three.js** (WebGL2, ACES tone mapping, PCF soft shadows) — `three`
- **TypeScript** strict, **Vite** bundler, **Vitest** unit tests, **Playwright** browser checks
- **Rapier 3D** (`@dimforge/rapier3d-compat`) for static world collision and spatial queries
- **Web Audio API** for fully procedural SFX + original music
- Native **Pointer Lock** + **Gamepad API**, DOM/CSS overlay UI
- No backend, no API keys, no external runtime assets.

## Simulation model
- **Fixed timestep 120 Hz** (`PHYSICS.fixedDt`), accumulator in `Game`, max frame dt 0.1 s.
- The **skateboard + rider is one controlled hybrid arcade body**, simulated by `SkateController` (`src/movement/`). Rapier holds static colliders only (world geometry). Queries (`raycast`, `castSphere`, `overlapSphere`) give ground normals, wall collision, landing surfaces and out-of-bounds checks.
- Presentation renders an **interpolated snapshot** between previous and current simulation states (`alpha = accumulator / fixedDt`). Camera, rider rig, board, VFX, audio and HUD never mutate authoritative state.
- Rendering is **frame-rate independent**; input look deltas are consumed per rendered frame, gameplay edges are consumed per fixed step.
- Coordinate conventions: 1 unit = 1 m; +Y up; yaw 0 faces **-Z** (north); positive yaw turns **left**; forward = `(-sin(yaw), 0, -cos(yaw))`; right = `(cos(yaw), 0, -sin(yaw))`. Board local: nose -Z, tail +Z, up +Y, right +X.

## Ownership rules
- **Orchestrator only:** `package.json`, lockfile, `vite.config.ts`, `tsconfig.json`, `index.html`, `src/main.ts`, `src/core/**`, `src/contracts/**`, `src/config/**`, `src/world/World.ts`, `src/world/WorldConnectors.ts`, `docs/**`, final `Game.ts`.
- Feature agents own their exclusive folders (listed in TASKS.md). **Never edit another team's files**; import through contracts and the module APIs in CONTRACTS.md.
- Only one system owns authoritative player movement: `SkateController`.
- Only one system owns authoritative run/score transitions: `ScoringSystem` + `Game` (challenges/flow).
- Shared rendering materials come from `src/rendering/Materials.ts`; no other agent edits that file.

## Update order (one rendered frame in `Game`)
1. `InputManager.consumeLookDelta()` → camera look.
2. Accumulate real dt (clamped). For each fixed step (≤ 12):
   1. `input = inputManager.sample(tick, simTime)`
   2. `controller.step(fixedDt, input, ctx)` → authoritative `PlayerState` + `BoardState`, emits gameplay events (`player:push`, `player:jump`, `player:land`, `trick:*`, `grind:*`, `manual:*`, `player:bail`).
   3. `trickEngine`/`grind`/`manual` run inside or alongside controller (see CONTRACTS).
   4. `challenges.tick(fixedDt, controller.state)`, `tutorial.tick(...)`, `scoring.tick(fixedDt)`, `session/collectible checks`, `progression.tick(fixedDt)`.
   5. `replay.record(...)` at 60 Hz.
   6. Advance tick/time.
3. `alpha = accumulator / fixedDt`; `controller.getInterpolated(alpha)` → `InterpolatedPlayer`.
4. Active camera (`FirstPersonCamera` by default, `ThirdPersonCamera` in third-person view, toggled with P) updates → `CameraTarget` applied to the shared `PerspectiveCamera`.
5. `playerRig.update(renderDt, player, board, alpha)`.
6. `effects.update(renderDt, player, board)`, `audio.updateListener(...)`, `audio.update(renderDt)`.
7. `challenges.updateMarkers(...)`, `lighting.update(renderDt, camera, focus)`.
8. `ui.update(renderDt, hudState)`.
9. `renderer.render(scene, activeCamera)`.

## Game flow states
`loading → title → (free | tutorial | challenge) ⇄ paused/menus → replay → gameplay → title`.
- Title runs an in-engine orbit camera around Embarcadero Plaza behind the title UI; simulation is paused.
- Menus pause simulation (and release pointer lock). Resuming requests pointer lock synchronously inside the click handler.
- Replay pauses simulation and feeds recorded frames to the player rig + replay camera; exiting restores live state (simulation stays where it was).
- Bails recover automatically to the last safety pose (recent grounded position or active session marker).
- Entering `Replay` only possible when frames exist; leaving always resumes cleanly.

## Scene graph
- `scene`
  - `worldRoot` (districts + connectors + base ground + dressing)
  - `playerRig.group` (board + rider, world-space transforms)
  - `challengeMarkers.group` (beacons/collectibles)
  - `effects.group`
  - lights, sky dome, clouds (owned by `LightingSystem`)
- Renderer: `powerPreference: 'high-performance'`, antialias on high+, pixel ratio capped by quality preset, shadows PCFSoft.

## Performance budgets (1080p high)
- Draw calls < 900 target (ideally < 500), triangles < 1.2M, 60 FPS on mainstream dGPU/iGPU.
- World districts: each < ~200 meshes; reuse geometries/materials where practical, use InstancedMesh for repeated props/windows/rail posts/boards.
- Shadow casters limited: sun shadow map ≤ 2048 (high), 1024 (medium), off/low (low); shadow camera fits current district.
- VFX pooled (no per-frame allocations in hot loops); replay buffer ≤ ~1500 frames (24 s @ 60 Hz).
- Reuse temp vectors; avoid creating objects every step in physics/controller.

## File map
```
src/
  main.ts                 boot + error overlay + dev harness
  Game.ts                 (orchestrator) integration & flow
  contracts/index.ts      shared types (frozen)
  config/tuning.ts        all gameplay tuning
  config/districts.ts     city plan / district centers
  core/                   EventBus, math, Settings
  physics/                RapierPhysics, debug
  input/                  InputManager, bindings, recorder
  movement/               SkateController + air/landing logic
  grinding/               GrindSystem
  balance/                ManualSystem
  tricks/                 TrickEngine + definitions data
  scoring/                ScoringSystem
  camera/                 FirstPersonCamera, ThirdPersonCamera (+ title orbit)
  animation/              trick curves, foot IK helpers
  player/                 PlayerRig (board + body)
  world/kit/              parametric obstacle toolkit
  world/props/            reusable props/dressing
  world/districts/        plaza.ts, park.ts, industrial.ts, downtown.ts, waterfront.ts
  world/                  World.ts, WorldConnectors.ts (orchestrator)
  rendering/              Materials.ts, Lighting.ts, Quality.ts, PerformanceMonitor.ts
  effects/                EffectsSystem
  audio/                  AudioSystem, music, sfx
  challenges/             ChallengeSystem, definitions, markers
  progression/            ProgressionSystem, deck skins, persistence
  replay/                 ReplaySystem + camera controller
  session/                SessionMarkerSystem
  tutorial/               TutorialSystem
  ui/                     GameUI + HUD/menus + components
  styles.css              UI styling (owned by UI agent)
  debug/                  tuning panel, deterministic harness hooks
tests/                    vitest unit/integration tests (exclusive files per agent)
e2e/                      playwright specs
docs/                     architecture, contracts, design, tasks, integration
```
