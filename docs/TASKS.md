# GRIPTAPE — Task Board

Status key: `[ ]` queued · `[~]` in progress · `[x]` reported (needs orchestrator verification) · `[V]` integrated & verified.

## Foundation (orchestrator) — complete
- [V] Scaffold, deps, strict TS, Vite 8, Vitest 5, contracts, tuning, EventBus, Settings, district plan, seed kit
- [V] `src/world/World.ts`, connectors, Game integration, `main.ts`, dev harness, README, TUNING/ARCHITECTURE/CONTRACTS/GAME_DESIGN
- [V] World integration checks (`tests/world-integration.test.ts`): spawns, grinds, challenge markers, gap heights, challenge roll-out audit
- [V] Challenge coordinates validated/repaired against final district builds (gap/challenge/landmark alignment)
- [V] First-person look-down framing repaired (torso hidden + arm sleeves tuck at steep look-down + camera collision anchor raised so it never pulls inside the rider)
- [V] EventBus payload ergonomics (bus injects `type`; emit accepts payload without `type`)
- [V] CSS base layout (`src/base.css`), favicon, gesture audio unlock click-race fix

## Wave 1 — all 20 packages integrated & verified
| ID | Owner | Files | Deliverable | State |
|---|---|---|---|---|
| P1 | physics | `src/physics/**`, `tests/physics-core.test.ts` | Rapier static world queries + debug view (17 tests) | [V] |
| R1 | rendering | `src/rendering/**`, `tests/rendering.test.ts` | 48 procedural materials, Lighting/sky, Quality/PerformanceMonitor (17 tests) | [V] |
| I1 | input | `src/input/**`, `tests/input.test.ts` | Keyboard/mouse/gamepad/pointer lock/buffering/recording (52 tests; THPS Xbox remap) | [V] |
| C1 | camera | `src/camera/**`, `tests/camera.test.ts`, `tests/camera-third.test.ts` | First-person + THPS-style third-person camera + title orbit | [V] |
| A1 | rig | `src/player/**`, `src/animation/**`, `tests/player-rig.test.ts`, `tests/secondary-motion.test.ts` | Detailed board + stylised rider + spring/inertia secondary motion | [V] |
| T1 | tricks | `src/tricks/**`, `tests/tricks.test.ts` | 24 trick definitions + TrickEngine (30 tests) | [V] |
| T2 | tech-tricks | `src/grinding/**`, `src/balance/**`, `tests/grind-manual.test.ts` | GrindSystem + ManualSystem (44 tests) | [V] |
| M1 | movement | `src/movement/**`, `tests/movement-controller.test.ts` | Authoritative SkateController (41 tests) + momentum-preserving flow pass, gamepad auto-push/manual latch | [V] |
| S1 | scoring | `src/scoring/**`, `tests/scoring.test.ts` | Event-driven combos & score (30 tests) | [V] |
| E1 | vfx | `src/effects/**`, `tests/effects.test.ts` | Pooled VFX system (17 tests) | [V] |
| F1 | audio | `src/audio/**`, `tests/audio.test.ts` | Procedural SFX, ambience, 4-track music | [V] |
| U1 | ui | `src/ui/**`, `src/styles.css` | Branding, HUD, menus, replay/tutorial overlays, fast travel, tutorial skip (23 tests) | [V] |
| W0 | kit/props | `src/world/kit/**`, `src/world/props/**`, `tests/world-kit.test.ts` | 23 prop builders + hardened kit (29 tests) | [V] |
| D1 | district: plaza | `src/world/districts/plaza.ts` | Embarcadero Plaza (18 tests) | [V] |
| D2 | district: park | `src/world/districts/park.ts` | Tidewater Skatepark (22 tests) | [V] |
| D3 | district: industrial | `src/world/districts/industrial.ts` | Dockyard Works (11 tests) | [V] |
| D4 | district: downtown | `src/world/districts/downtown.ts` | Marigold Street (16 tests) | [V] |
| D5 | district: waterfront | `src/world/districts/waterfront.ts` | Coral Bay Boardwalk (11 tests) | [V] |
| G-SYS1 | challenges/tutorial | `src/challenges/**`, `src/tutorial/**` | 25 challenges + markers + tutorial (live grind/manual progress, unlock/level toasts) | [V] |
| G-SYS2 | progression/replay | `src/progression/**`, `src/session/**`, `src/replay/**` | XP/decks/save, markers, replay (42 tests) | [V] |

## Wave 2 — QA, research & review repairs — complete
- [V] Browser flow/UI QA (`e2e/qa-flows.spec.ts`, 16 tests) — passed against final preview
- [V] Gameplay mechanics/challenges QA (`e2e/qa-gameplay.spec.ts` 7 tests + `qa-gameplay-findings.spec.ts` 3 regression guards) — 10/10 passed; report `test-results/qa-gameplay/QA-GAMEPLAY-REPORT.md`
- [V] Performance & stability (`scripts/qa-perf.mjs`, `tests/qa-performance.test.ts`, `docs/PERFORMANCE.md` + post-optimization addendum)
- [V] Independent game/art review (`docs/QA_REVIEW.md` + resolution addendum, 121 screenshots in `test-results/review/`)
- [V] Character anatomy, rigging, skating physics research (`docs/CHARACTER_RIGGING_RESEARCH.md`) + applied secondary motion
- [V] Natural movement / flow research (`docs/NATURAL_MOVEMENT_RESEARCH.md`) + applied momentum-preserving carve, powerslide drift, pump, air-spin 360s
- [V] First/third-person camera switching (**P**) + THPS follow camera (`e2e/camera-view.spec.ts`)
- [V] Xbox THPS gamepad layout, auto-push, manual latch, carve/360 spins (`e2e/gamepad-thps.spec.ts`)
- [V] Focused repair tasks from QA/review findings (see `docs/INTEGRATION.md` and `docs/QA_REVIEW.md` addendum)
- [V] Final verification, production build, dev server live on 5173

## Verification snapshot (final)
- `npm run verify`: TypeScript clean; Vitest **27 files / 538 tests passed**; production build succeeds (`dist/assets/index-BalwtKyi.js` 5.89 MB minified / ~2.1 MB gzip, CSS 109 KB).
- Browser suites (production preview, system Chrome): final combined Playwright run **31/31 passed** (orchestrator 5: `smoke`, `flows`, `tour`, `camera-view`, `gamepad-thps`; QA flows 16; QA gameplay 7 + findings 3) in 4.7 min, zero page/console errors.
- Dev server `http://127.0.0.1:5173/` and preview `http://127.0.0.1:4173/` live.
- Residual low-severity items documented in README "Verified limitations", `docs/QA_REVIEW.md` addendum and `docs/INTEGRATION.md`.

---

## OPERATION KICKFLIP expansion - complete

| Milestone | Scope | State |
|---|---|---|
| M1 Playable combat prototype | Free Skate preserved; Style Energy; trick/scoring integration; playable campaign mission; widened to full catalog below | [V] |
| M2 Customization | Garage hub + 10 stations; 36 weapons; 120 components; physical 3D workbench with 10 tabs; persistent loadouts/presets | [V] |
| M3 Polished vertical slice | Chapter 1 (3 missions) + The Fun Police Commissioner; progression/economy; procedural audio + dynamic music; VFX; HUD; workbench polish | [V] |
| M4 Content expansion | All 36 weapons, 120 components, 5 chapters / 15 missions, 5 bosses, 10 enemy archetypes, 6 modes, 5 abilities, destructible scenery, floating fortress, garage evolution | [V] |
| M5 Release quality | Typecheck clean; 38 Vitest files / 1002 tests; Playwright operation + legacy suites; production build; persistence tests; visual screenshot review; docs/attribution/limitations | [V] |

### Expansion verification snapshot

- `npm run typecheck`: clean.
- `npm run test`: **38 files / 1002 tests passed** (includes 9 new `tests/operation-*.test.ts` suites).
- `npx vite build`: succeeds; see `docs/INTEGRATION.md` for final asset fingerprint. Vite prints the expected >2500 kB chunk advisory.
- `e2e/operation-kickflip.spec.ts`: **3/3 passed** (title CTA/mode select/Free Skate; campaign mission + trick-combat + enemies + boss + workbench paint + garage + progression; persistence reload + Freedom Run + LBS + Trick or Die + abilities + Sandbox).
- Full Playwright run result and bundle fingerprint recorded in `docs/INTEGRATION.md`.
- Dev server `http://127.0.0.1:5173/` and preview `http://127.0.0.1:4173/` live.
