# GRIPTAPE — Developer Tuning Guide

All gameplay feel lives in a few files. Nothing is baked into assets, and there is no build step required to tune: edit, save, and Vite hot-reloads.

## 1. Central tuning — `src/config/tuning.ts`

| Group | What it controls | Things to tweak first |
|---|---|---|
| `PHYSICS` | Fixed simulation rate (`fixedDt = 1/120`), player gravity (`16.5 m/s²`), world gravity, max catch-up steps | `playerGravity`, `fixedHz` (keep 120 unless profiling) |
| `MOVEMENT` | Push cadence/acceleration/cap, rolling resistance, braking, powerslide, carve rate/grip, air spin, landing tolerances, bail timing, world radius | `pushAccel`, `pushInterval`, `pushMaxSpeed`, `carveRate`, `carveGrip`, `ollieMinSpeed`/`ollieMaxSpeed`, `chargeMaxTime`, `airSpinAccel`, `bailImpactSpeed`, `landingYawTolerance` |
| `GRIND` | Detection radius, entry angle, balance gravity/noise/input strength, fail threshold, pop-up speed, rail friction, exit speed | `detectionRadius`, `maxApproachAngleSin`, `balanceGravity`, `balanceNoise`, `balanceInput`, `popUpSpeed` |
| `MANUAL` | Entry speed, balance dynamics, nose/regular score rates, fail threshold | `balanceGravity`, `balanceInput`, `balanceNoise`, `manualScoreRate`, `noseScoreRate` |
| `TRICKS` | Flip/shove durations, combo input window, catch window, grab scoring, rotation bonuses | `flipDuration`, `comboInputWindow`, `catchWindow`, `grabScorePerSecond` |
| `SCORING` | Multiplier step/cap, bank delay, landing grace, grind/manual accrual, repeat penalty, variety bonus, bail penalty, XP rate | `multiplierStep`, `multiplierStep` / `maxMultiplier`, `comboBankDelay`, `landingGrace`, `repeatPenalty`, `bailPenalty` |
| `CAMERA` | FOV and speed FOV boost, eye height, look sensitivity/pitch limits, roll/bob/landing dip, collision radius, title orbit | `defaultFov`, `fovSpeedBoost`, `steerRoll`, `carveLean`, `landingDip`, `cameraRoll` via settings |
| `BOARD` | Deck/wheel/truck dimensions shared with the rig | `length`, `width`, `wheelRadius` |
| `SURFACE_DEFINITIONS` | Per-surface push grip, rolling drag, carve grip, jump scale, grind friction, spark/dust/audio character | `rollDrag`, `carveGrip`, `grindFriction`, `spark` |
| `INTERACTION` | Marker cap, collectible/checkpoint radii | `markerMaxCount` |
| `REPLAY` | Record rate, buffer seconds, slow-mo steps | `bufferSeconds`, `slowMoTimes` |

Units: metres, seconds, radians. Yaw 0 faces −Z; positive yaw turns left. Forward(yaw) = `(-sin(yaw), 0, -cos(yaw))`.

### Feel targets (current)
- Push cruise: ~6–9 m/s within 2 s of holding W; fast cruise 10–14 m/s with slope/pumping; downhill 18+ m/s. On a gamepad, active-pad auto-push cruises toward `MOVEMENT.autoPushSpeed` (8.6 m/s) until keyboard/mouse input takes over.
- Coasting: rolling drag is surface dependent (`rollResistance 0.085` + `rollDrag` ≈ 0.04 marble, 0.065 concrete, 0.145 asphalt). A 3 s push reaches ~10.35 m/s and still rolls ~8.2 m/s after 1.5 s of coasting.
- Carving: `carveRate 3.1 rad/s` with speed falloff above 7 m/s; digital keys ramp through `steerResponseRate 9 /s`; `carveFlowAccel 0.42 m/s²` keeps 3–12 m/s linked carves alive; slope carving adds `pumpAccel 1.8 m/s²`. A 0.6 s carve at 7.9 m/s turns ~97° and keeps ~91% speed.
- Powerslide: available above 2.6 m/s; `powerslideCarveFactor 1.45`, `powerslideGrip 0.82`, `powerslideDecel 0.85 m/s²`, slip cap 0.7 rad. Holding Shift + steer drifts ~193° in 0.8 s while keeping ~62% speed instead of spinning out.
- Braking: `brakeDecel 6.8 m/s²` stops from 7.9 m/s in ~1.1 s without reversing.
- Ollie apex: ~0.35 m minimum pop to ~0.95 m fully charged (0.62 s hold, ~0.67 s airtime) — `v² / (2g)`. Air spin `airSpinAccel 20 rad/s²`, `airMaxSpin 11 rad/s` lets a full-charge flat ollie complete a clean 360.
- Jump buffer 135 ms, coyote 105 ms, powerslide entry ≥ 2.6 m/s.
- Clean landing yaw tolerance ±35.5° with snap assist inside ±24°; 180° landings become switch, 360° lands regular.
- Vertical impact above 13.2 m/s bails; heavy landings compress the camera above 8.4 m/s.
- Manuals/grinds fail when |balance| reaches 1.0; danger highlights at 0.68. Grind/manual duration challenges update HUD progress live while held.

### Chaining flow (easing trick links)
- **Flip timelines** (`TRICKS`): `flipDuration 0.30`, `shoveDuration 0.28`, `varialDuration 0.34`, `treFlipDuration 0.42`, `fsShoveDuration 0.28`. A tap ollie (~0.41 s air) fits one flip; a full-charge ollie (~0.67 s) fits two basic flips or flip→shove.
- **Combo links:** `comboInputWindow 0.22` s for kickflip/heelflip + shove-it (360 Flip / Varial Kickflip); `catchWindow 0.25` s shapes flip timing quality.
- **Late catch:** `lateCatchMinProgress 0.72` and `lateCatchQuality 0.72` — a flip at ≥72% rotation on touchdown completes at 72% quality instead of a full bail; earlier flips still miss and fail.
- **Flip queue:** `TrickEngine` stores one follow-up flip/shove while active; starts it when the first finishes only if estimated `timeToLand >= duration × lateCatchMinProgress` (passed by `SkateController` from height/vertical velocity). Dropped on land/cancel/bail.
- **Controller buffers** (`src/movement/constants.ts`): `grindBufferTime 0.24` s (air lock-on, pre-landing, and ground snap while rolling), `manualBufferTime 0.26` s (buffered manual/nose manual before clean landing), `trickBufferTime 0.18` s (flip/shove pressed on ground/manual/grind, fired on first air step; supports same-tick pop + trick).
- Research and measurements: [NATURAL_MOVEMENT_RESEARCH.md §7](NATURAL_MOVEMENT_RESEARCH.md).

### Physical bails & dynamic street props
- `src/animation/activeRagdoll.ts` — active-ragdoll angular integrator for bails (trigger velocities from forward/lateral/fall speed; bounds `MAX_PITCH 1.35`, `MAX_ROLL 1.5`, `MAX_YAW 0.85`; ground angular damping `5.2 /s`; bounce detection; arm/leg flop springs; recovery decay `14 /s`). Tuned in-file; expose via `rig.getRagdollDebug()`.
- `src/physics/DynamicProps.ts` — `DEFS` per prop kind (`radius`, `halfHeight`, `mass`, `friction`, `restitution`, `rollCoupling`), gravity `16.5 m/s²`, max launch speed `24 m/s`, sleep thresholds `speed < 0.14`, `angVel < 0.55`, `sleepTimer > 0.35 s`. Placement candidates in `defaultStreetPropSpecs()` validated at load against the static Rapier world (flat ground `y ∈ [-0.25, 0.14]`, `overlapSphere` radius `0.27` clear). Rendering uses 3 `InstancedMesh`es (cone/can/box) with merged vertex-coloured geometry.

### Low-level constants
A handful of solver/edge constants live beside the controller in `src/movement/constants.ts`: `steerResponseRate`, `carveFlowAccel` / `carveFlowMaxSpeed`, `autoPushSpeed`, `pumpAccel` / `pumpMinSteer`, `grindBufferTime`, `manualBufferTime`, `trickBufferTime`, ground probe offsets, wall-slide damping, bail recovery cadence, etc. They are documented inline and kept separate so the central file remains the primary design surface. The research behind these values is in [NATURAL_MOVEMENT_RESEARCH.md](NATURAL_MOVEMENT_RESEARCH.md) and [ARC_RAIDERS_PHYSICS_RESEARCH.md](ARC_RAIDERS_PHYSICS_RESEARCH.md).

## 2. Settings & accessibility — `src/core/Settings.ts`

Runtime settings stored under `griptape:settings:v1`:
`mouseSensitivity` (0.2–3.0), `invertY`, `fov` (72–112), `motionIntensity` (0–1.5, scales FOV kick, roll, bob and shake; 0 disables them), `cameraRoll`, `headBob`, `showSpeedometer`, `showHints`, `showFps`, `quality` (`low|medium|high|ultra`), `masterVolume`, `musicVolume`, `sfxVolume`, `muted`, `units` (`metric|imperial`), `uiScale` (0.8–1.3).

Quality presets (`src/rendering/Quality.ts`): pixel ratio cap, shadow enable/size/distance, particle scale, MSAA request, fog distances, cloud layers, texture anisotropy. Changing quality updates renderer pixel ratio/shadow settings, lighting, VFX and material shader flags live.

## 3. Content data

- **Trick catalogue:** `src/tricks/trickDefinitions.ts` — add a `TrickDefinition` and a recognition rule in `src/tricks/TrickEngine.ts` to extend. Visual curves are driven by `flipTurns`, `shoveTurns`, `visual`, duration and `BoardState` fields consumed by `PlayerRig`.
- **Challenges:** `src/challenges/definitions.ts` — pure data (`ChallengeDefinition`). World coordinates are world-space = district center (`src/config/districts.ts`) + local point. Targets, time limits, checkpoints, collectibles, gaps and zones are interpreted by `ChallengeSystem`.
- **Deck skins / wheel colors / achievements:** `src/progression/DeckSkins.ts`; persistence key `griptape:save:v1` with `version: 1`.
- **Districts:** each file in `src/world/districts/` exports one builder returning a `DistrictBuild` via `DistrictKit` (colliders, grind targets, spawns, landmarks, obstacles from the same dimensions). World assembly and connectors are in `src/world/World.ts` and `src/world/WorldConnectors.ts`; centers/gates are in `src/config/districts.ts`.
- **Audio:** `src/audio/tracks.ts` holds the four original track patterns/metadata; synth layers live in `SfxEngine`, `AmbienceEngine` and `MusicEngine`.
- **UI copy/style:** `src/ui/**` and `src/styles.css`; shared UI data comes from `UiMenuData` (built by `Game.buildMenuData()`).

## 4. Tuning workflow

1. `npm run dev` and open http://127.0.0.1:5173.
2. Press **F3** to toggle physics collider wireframes while tuning ramps/rails.
3. In the console, `window.__GRIPTAPE__` exposes:
   - `getState()` — flow, tick, player/board state, score, HUD, FPS, draw calls, triangles, errors.
   - `startFreeSkate()`, `startChallenge(id)`, `teleport(districtId)`, `teleportPose({position, yaw})`.
   - `setVirtualAction(action, down)`, `pulseAction(action)`, `setVirtualAxes(steer, push, brake)`, `injectLook(dx, dy)`, `clearVirtual()`, `advance(seconds)` for deterministic input without a real mouse/keyboard.
   - `startReplay()`, `exitReplay()`, `replaySeek(fraction)`, `replayCamera()`, `replaySpeed()`.
   - `setSetting(key, value)`, `getChallenges()`, `getWorld()`.
4. Verify with `npm run verify` (typecheck + Vitest + production build). Run `npm run test:e2e` for the browser suite when changing flow/input/UI.

## 5. Adding a district or obstacle

- Use `DistrictKit` helpers (`box`, `ledge`, `rail`, `stairs`, `bank`, `curb`, `manualPad`) or add custom mesh + `ColliderSpec` + optional `GrindTarget` in the district's builder. Every collider needs visible geometry; every grind line's `start`/`end` Y must sit on the visual grind surface.
- Keep playable ground at y ≥ 0.02 (global ground collider sits at y = 0) and leave the district's connector gates open.
- Register a builder in `src/world/World.ts` and add its center/palette to `src/config/districts.ts`.
- Add a structural + raycast test under `tests/` to confirm trimesh winding/normals and spawn clearance.

## 6. Performance checks

`PerformanceMonitor` (renderer info + frame timing) records FPS, frame ms, draw calls, triangles, geometries, textures, programs, long frames, worst frame and JS heap. `window.__GRIPTAPE__.getState()` returns the latest values. Target: 60 FPS at 1080p on mainstream hardware, draw calls well under ~900, triangles under ~1.2 M. Use quality presets to scale shadows, pixel ratio, particles and cloud layers. Actual measured results from the QA pass are recorded in `docs/INTEGRATION.md`.
