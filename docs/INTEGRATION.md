# GRIPTAPE — Integration Log

## Status: production build verified — Wave 2 QA complete, review repairs integrated

- **Unit/integration tests:** `npm run verify` passes — strict TypeScript clean; **27 Vitest files / 538 tests passed** (last full run 2026-12-15). Production build succeeds: `dist/assets/index-BalwtKyi.js` 5,892,215 B minified (~2.1 MB gzip incl. Three + Rapier) and `index-eIji5FUk.css` 109,402 B.
- **Browser QA (production preview, system Chrome + Intel UHD via ANGLE):**
  - **Final combined Playwright run: 31/31 passed** in 4.7 min with zero page/console errors (`npx playwright test --reporter=dot` against `http://127.0.0.1:4173`), covering all 8 specs below (run after the expected-failure guards were fixed; two test-spec robustness tweaks added polling waits for screen enter transitions and combo-bank settle).
  - Orchestrator: `e2e/smoke.spec.ts`, `e2e/flows.spec.ts`, `e2e/tour.spec.ts`, `e2e/camera-view.spec.ts`, `e2e/gamepad-thps.spec.ts` — **5/5 passed**, zero page/console/HTTP errors.
  - Flows QA: `e2e/qa-flows.spec.ts` — **16/16 passed** (title/menus/navigation, challenges, full 9-step tutorial, real keyboard+mouse defaults, replay, settings, customize, HUD, 4 viewports).
  - Gameplay QA: `e2e/qa-gameplay.spec.ts` (7 tests) + `e2e/qa-gameplay-findings.spec.ts` (3 defect-watch tests, now normal regression guards) — **10/10 passed**; report `test-results/qa-gameplay/QA-GAMEPLAY-REPORT.md`.
  - Perf/stability harness: `scripts/qa-perf.mjs`; see [PERFORMANCE.md](PERFORMANCE.md) and its post-optimization addendum.
- **Servers:** dev `http://127.0.0.1:5173/` (Vite, HMR) and production preview `http://127.0.0.1:4173/` serving `dist/`, both live.
- **Reproduce browser suites:** `$env:PLAYWRIGHT_BASE_URL='http://127.0.0.1:4173'; npx playwright test` (Playwright uses system Chrome, headless).

## New in this pass (user requests)

### 1. First / third-person camera switching
- `P` toggles first-person ↔ third-person in play; persisted as `griptape:cameraView`; HUD/toast confirms. Both modes share the single `PerspectiveCamera`.
- `src/camera/ThirdPersonCamera.ts`: collision-swept orbit boom, smoothed follow, speed/FOV kick, landing dip, ground clamp; debug hooks `toggleCamera()`, `setCameraView()`, `cameraView` in state.
- E2E: `e2e/camera-view.spec.ts` (toggle, persistence, pause-menu fast travel, tutorial skip).

### 2. THPS-style natural follow camera
- Follow heading is a blend of body yaw and **velocity heading** (`GROUND_FOLLOW_BLEND 0.88`, `MANUAL 0.72`, `AIR 0.2`; grinds/bails follow body yaw) so carves sweep the view, switch/fakie landings keep the camera looking down the line, and air spins swing it partway with the body.
- Auto-recenter after right-stick/mouse free-look: 0.32 s delay, 3.4 /s while rolling, 6.8 /s while steering/airborne/fast; elevation eases back during active riding.
- Framing: 4.2 m boom, 1.15 m pivot, 0.285 rad base elevation, 0.72 m look-ahead along the camera travel heading, skater in the lower third. Settings sensitivity/invertY/motion intensity still apply.

### 3. Xbox THPS gamepad layout + carving / 360 spins
- Mapping (`src/input/bindings.ts`, `InputManager.ts`): LS/D-pad carve/spin/balance + modifiers; A ollie (hold/release); X dynamic flips (neutral/Left Kickflip, Right Heelflip, Down Pop Shove-it, Up 360 Flip, Down-Left Varial Kickflip); B grab (Left Melon / neutral-Right Indy); Y grind (Up Nosegrind, Down 5-0, Left Boardslide, Right Crooked, neutral 50-50); LB spin-left / powerslide; RB spin-right / brake; LT hold manual; RT switch stance; Back challenges; Start pause; L3/R3 place/return marker.
- Left stick past 50% emits `rotateLeft/rotateRight` in the air (same as LB/RB); LS Up→Down / Down→Up flicks emit manual / noseManual; gamepad manuals latch in `SkateController` until pop/brake/LB/bail. Active pad latches `gamepadActive` and auto-pushes toward 8.6 m/s until keyboard/mouse input takes over. RT no longer pushes; readings exposed in Controls screen.
- Tuning: `carveRate 3.1`, `carveHighSpeedFactor 0.54`, `powerslideCarveFactor 1.45`, `powerslideGrip 0.82`, `powerslideDecel 0.85`, `powerslideMinSpeed 2.6`, `airSpinAccel 20`, `airMaxSpin 11.0`, `brakeDecel 6.8`; left-stick carve 360 and powerslide 360 verified in `e2e/gamepad-thps.spec.ts`.

### 4. Natural physics movement & flow
- Momentum-preserving grip redirect in `simulateGroundMotion` (99% carve / 96% powerslide retained per step before real drag/friction): speed no longer bleeds exponentially when yaw outruns grip.
- Progressive steering (`steerResponseRate 9 /s`), carve flow pump (`carveFlowAccel 0.42 m/s²` under 12 m/s), stronger transition pump (`pumpAccel 1.8 m/s²`), lower rolling resistance/surface `rollDrag`, faster air-spin spool-up for flat 360s, `brakeDecel 6.8`.
- Research, formulas, sources, tuning map and measured before/after numbers: **[NATURAL_MOVEMENT_RESEARCH.md](NATURAL_MOVEMENT_RESEARCH.md)**.

### 5. Character rigging & secondary motion research
- [CHARACTER_RIGGING_RESEARCH.md](CHARACTER_RIGGING_RESEARCH.md) documents anatomy/rigging/skating-animation/physics findings and the upgrade path.
- Applied: `Spring1D` landing bounce + `InertialLag3D` hand/torso inertia (`src/animation/secondaryMotion.ts`, `RiderBody.ts`), head scale 0.93, sleeve cuffs, relaxed wider FP hands, slimmer FP legs, camera collision anchor 1.15 m.

## Verified player journeys (manual + automated specs)

- Title (in-engine golden-hour orbit over Embarcadero Plaza) → Free Skate with pointer-lock request inside the click gesture; audio unlocks on first gesture; soundtrack starts. Tutorial → **Backspace** (or HUD Skip) exits cleanly to free skate; Pause → **TRAVEL** buttons fast-travel to any district.
- Push 3 s reaches **10.35 m/s** / 18.4 m; coast 1.5 s keeps **8.21 m/s**; brake stops from 7.87 m/s in **1.1 s**. Carve 0.6 s turns −97° and keeps 91% speed; powerslide 0.8 s turns −192.6° at 39.2° slip and keeps 62% speed.
- Full-charge flat ollie → Q/E hold lands clean **Frontside/Backside 360 (+450)**; gamepad LS hold likewise lands a clean Frontside 360. 180° landings switch stance and yaw-snap; sketchy/bail outcomes recover automatically.
- Tricks: kickflip/heelflip/shove-it/variations/360 flip/grabs register on real LMB/RMB/MMB and virtual/gamepad input, feed trick card, combo multiplier, land and bank; combo chain Kickflip→Manual banked 511.
- Grinds/manuals: North Rail Ledger run-up and lock at 6.49 m/s with live HUD progress (1.81 s at 1.81 s of a 2.5 s target), balanced run-out, pop-out, bail separation/recovery; manual balance, auto-bail and live progress verified. Challenge completion shows toasts, **new-challenge unlock** toast, and **level-up** toast; save persists across reload.
- All 5 districts load grounded; all 25 challenge starts/definitions audited by `tests/world-integration.test.ts` and `tests/qa-gameplay.test.ts`; 15 of 25 challenges (all 11 kinds) completed end-to-end in QA; locked/timeout/cancel/restart paths tested.
- Replay: rolling 60 Hz buffer, follow camera replays the recorded active camera with rig hidden, orbit shows full rider, free camera; play/pause/restart/speed/timeline scrub/camera hotkeys and overlay buttons; clean exit.
- Menus/settings/customize/accessibility verified across 4 viewports (1280×720 → 1920×1080), UI scales, quality switching, persistence.

## Fixes applied from QA / independent review

- **Review #1/#2 FP body & readability (partially addressed):** first-person torso hidden when looking down, sleeves tuck at steep look-down, slimmer FP legs, relaxed wider hands with cuffs, camera anchor at 1.15 m, automatic look-ahead. *Still stylised* — articulated finger geometry, full v2 arm/hand model and FP board-forward framing during riding-pitch kickflips remain future polish (documented).
- **Review #3 Powerslide spin-out:** fixed via grip-redirect momentum preservation and retuned slide (see research doc); measured 62–64% speed retained after 0.8 s drift.
- **Review #4 Challenge start beacon in camera:** start marker suppressed within range of the player at spawn; QA verified start views clear.
- **Review #5 Replay Follow decapitated rig:** follow replay hides the rig in first-person mode; recorded third-person replay shows the full rider; orbit/free show complete rider.
- **Review #6 Challenge start poses:** North Rail Ledger run-up moved out to build 6.2–6.5 m/s; Eight-Stair Handoff yaw fixed; Forklift Footprint moved to flat spawn; challenge-start roll-out/push audit added in `tests/world-integration.test.ts`.
- **Review #7 Tutorial manual copy & skip:** copy now says hold C and release to drop; visible **SKIP TUTORIAL [BACKSPACE]** button added plus Backspace shortcut under pointer lock; grind copy says pop then F.
- **Review #8 Challenge integrity:** gap trigger discs made disjoint with y-armed take-off check (`armGap` requires near take-off height); Dockyard Rail Haul target 1.8 s; checkpoint/zone radii and coords corrected (North Rail, Container Canyon, Pier funbox gap, Forklift, Beacon Deck 2.5 s, Street Stories zones).
- **Review #9 Fast travel & signs:** Pause menu TRAVEL buttons for all 5 districts (blocked during active challenge); downtown mirrored gate sign replaced with two-sided correct textures; connectors use district materials; industrial asphalt lightened/tiled.
- **Review #10 Surface/skyline pass:** plaza promenade uses polished concrete (no dark squiggle carpet); downtown backlots got instanced window bands; connector aprons use destination materials.
- **Additional fixes:** pointer-lock Escape auto-pause, audio gesture click-race, district PointLight pool 13→3 active + dummy lights, shadow caster pruning, quality switch avoids full material recompile unless shadows toggle, challenge progress toast/cue, trick card no longer shows "CATCH ×0.00", hint shortened, `cancelChallenge` resets mode, replay UI/rig handling, spawn moved to `(0, 0, 24)` yaw `0.3`.
- **QA findings F-01/F-02/F-03:** flat-ground 360 spin (fixed: clean 360 both directions); live grind/manual challenge HUD progress via `ChallengeTickContext.grindTime/grindDistance/manualTime`; new challenge unlock and level-up toasts in `Game`.
- **QA gameplay F-04..F-09 (low) left documented:** session-marker cycling not exposed in UI (latest active, 6th recycles oldest); “Find a Rail” step has no waypoint; two low-priority challenge copy/placement notes; impact-bail threshold only reachable from >5.3 m free fall; FP leg/hand visual style; North Rail run-up lateral margin (passes deterministically; straight-push lock is tight).

## Open / residual items

- **Low-severity UI QA notes (flows):** the dedicated HUD challenge-complete banner (`[data-testid="hud-banner"]`) and the tutorial-completion card state never become visible because challenge/tutorial state resolves in the same tick the HUD hides those panels; toasts (“Challenge complete…”, “Tutorial complete…”) provide the feedback instead. The replay Follow rig heuristic can misread buffers recorded entirely through `debug.advance()` (fixed-step batch records a stale camera distance); real-time replay recording is unaffected.
- Low-severity visual/onboarding items above and in `docs/QA_REVIEW.md` resolution addendum; full FP body v2 & board-forward flip framing; menu DOM perf on real hardware.
- Human listening test and physical Xbox controller test were not possible in this headless environment; gamepad verified through synthetic standard-mapping pad in Playwright.
- Canonical full 50 s perf JSON not preserved from the earlier temporary directory; a shortened post-optimization harness run is recorded in `test-results/perf/perf-results.json` and summarized in `docs/PERFORMANCE.md`. Real-GPU 1080p/60 FPS validation remains outstanding.

## Agent handoff protocol (historical)

- All 20 Wave-1 packages integrated and verified; Wave-2 QA agents produced `qa-flows.spec.ts`, `qa-gameplay.spec.ts`, `qa-gameplay-findings.spec.ts`, `tests/qa-gameplay.test.ts`, `docs/PERFORMANCE.md`, `docs/QA_REVIEW.md`, and the independent character research. Workspace is not a git repo; nothing staged.

---

## OPERATION KICKFLIP - expansion integration

### Architecture
- Shared types: `src/contracts/operation.ts` (re-exported from `src/contracts/index.ts`), world anchors in `src/operation/constants.ts`.
- Runtime orchestrator: `src/operation/OperationKickflip.ts` instantiated in `Game.init()`; Game passes scene/camera/physics/input/controller/events/settings/UI root/audio/world + flow callbacks. `Game.frame` scales fixed-step accumulation by `operation.getTimeScale()` (Bullet Time/slow-mo/sandbox), skips simulation while an Operation/Workbench overlay is blocking, and calls `operation.frameUpdate()` for VFX/viewmodel/audio/HUD/workbench rendering. `stepSimulation` calls `operation.stepFixed()` after the authoritative controller and dynamic props; `SkateController` gained `setGravityScale()` for Gravity Vacation/sandbox; `InputManager.setCombatMode()` remaps mouse trick inputs to J/K/L only in Operation modes.
- Modules: catalog weapons/components, loadout resolver+persistence, StyleEnergySystem + 5 abilities, CombatSystem (firing modes, projectiles, specials, charge), modes (Freedom Run generator, LBS waves/upgrades, sandbox rules), EnemySystem + bosses, CampaignSystem + OperationProgression, procedural 3D weapon models + OperationVfx, WeaponViewModel + OperationAudio, OperationUI + CSS, Workbench + CSS, OperationEnvironment (garage, floating fortress, arena dressing, DestructibleScenery).
- New GameSettings fields: `cameraShake`, `viewmodelMovement`, `motionBlur`, `screenEffects`, `slowMoIntensity` (sanitized/persisted with existing settings; exposed in Settings screen sliders).
- Debug API additions (`GriptapeDebugApi`): `startOperationMode`, `startOperationMission`, `openOperationModeSelect`, `openOperationCampaign`, `openOperationGarage`, `openOperationWorkbench`, `closeOperationWorkbench`, `getOperationState`, `getOperationHud`, `setOperationInput`, `loadOperationWeapon`.

### Verification (final, after expansion)
- `npm run typecheck`: clean (0 errors).
- Vitest: **38 files / 1002 tests passed** including `operation-catalog` (74), `operation-combat` (98), `operation-enemies` (21), `operation-campaign` (53), `operation-models-vfx` (32), `operation-viewmodel-audio` (26), `operation-ui` (51), `operation-workbench` (65), `operation-environment` (21), plus all original suites (input/controller/cameras/etc.).
- `e2e/operation-kickflip.spec.ts`: 3/3 passed (screenshots in `test-results/operation/`).
- Full Playwright regression: 36/36 passed in 7.8 min on build index-By_sT7iB.js (`test-results/final-e2e-op.log`); QA 8 HUD flake fixed. Subsequent fixes (shooting torso hit-centres and Freedom Run skyway) were verified with the operation suite: campaign mission test passes with real shots landing (`hits > 0`, `damage > 0`), and persistence/alt-modes test passes with skyway elevation/grounded/32-gates/lap-2 transition assertions. Final full-suite rerun recommended after reloading preview.
- Build fingerprint: `dist/assets/index-B3kmvj-1.js` 6,996,720 bytes (~7.00 MB minified) / gzip 2,352.08 kB (~2.35 MB); `dist/assets/index-CowEQmx5.css` 298,690 bytes (~299 KB minified) / gzip 49.54 kB (~50 KB); Vite chunk-size warning expected.
- Servers: dev `http://127.0.0.1:5173/`, preview `http://127.0.0.1:4173/`.

### Expansion limitations
See `docs/OPERATION_KICKFLIP.md` section 15 and `docs/QA_REVIEW.md` addendum: ARC Raiders transfer is design-philosophy not literal ML/Unreal; Freedom Run runs on a dedicated elevated skyway deck (its own 32 sloping segment + guard-wall colliders, no world landmarks in-lane, lap 2+ re-seeded by teleport); Sandbox tuning is state-backed with informational panel; enemy AI is arena-bounded; bundle is large (single chunk); no human audio/physical gamepad/dedicated-GPU validation.
