# Natural Movement & Flow — Research and Application

This note records the physics/motion research behind GRIPTAPE's **"flow"** pass: what real skateboarding does, what arcade skate games do to make it feel good at 120 Hz, and exactly which knobs in the codebase implement each idea. It complements [CHARACTER_RIGGING_RESEARCH.md](CHARACTER_RIGGING_RESEARCH.md) (body, rig and landing biomechanics).

> **Scope:** GRIPTAPE uses a **deterministic hybrid arcade model**, not a rigid-body skateboard simulator. `SkateController` owns planar momentum, carving, slopes, air spin and landings; visuals (board flip/shove/pitch, rider lean, compression, secondary motion) read from that authoritative state. The goal is *natural-feeling* flow — speed that carries through carves and powerslides, arcs that build smoothly, pumping downhill, readable air rotations and landings that absorb impact.

---

## 1. What real skateboarding physics says

| Principle | What happens in reality | Source |
|---|---|---|
| **Turning is lean-to-steer, not direct steering** | Tilting the deck compresses the bushings; the trucks rotate the axles by `tan σ = tan λ · sin γ` (rake `λ`, deck tilt `γ`). Kinematically this behaves like a bicycle model: yaw rate is proportional to forward speed and truck angle (`ψ̇ = v/L · tan σ`). | HUSKY humanoid-skateboard paper (RSS 2026); Schmitt/“Skateboard speed wobble” HAL preprint; Cal Poly Ackermann truck study |
| **A carve redirects momentum; it does not brake** | In a clean carve the wheels roll without lateral slip; the ground's centripetal force is perpendicular to velocity and does no work. Speed is governed mostly by rolling resistance, bearing drag and air drag. | Dartmouth “Optimizing Skateboard Lean Steer Physics” (optimal lean equilibrium `v² = g r tan φ`); HUSKY non-holonomic rolling constraints |
| **Trucks react differently with speed** | The same deck tilt gives a fixed turn radius, so centripetal acceleration grows with `v²`; high speed makes small inputs twitchy, while low speed needs larger lean to turn. | Dartmouth lean-steer paper; Cal Poly turn-to-lean ratio study |
| **Pumping adds energy by timing centre-of-mass motion** | Crouch through the flat/bottom of a transition, extend up the curved wall. In the variable-pendulum model this changes the rider's radius/inertia at the right moment and increases speed without pushing. | Kogelbauer et al., *Phys. Rev. Research* 6, 033132 (2024), summarized by Physics World / Nature; Exploratorium “Pumping for Speed”; Real-World Physics Problems |
| **Flat-ground pumping is rhythmic carving** | Alternating heel/toe weighting through turns creates centripetal thrust; weighting also increases traction for sharper turns and “un-weighting” is what lets wheels break into a powerslide. | Daniel Gesmer, “How to Pump” (NCDSA); Wikipedia “Pump (skateboarding)”; CityLegends carving/powerslide guide |
| **Powerslides are controlled un-weighting, not an emergency stop** | Shift weight back, break rear wheels loose, hold a drift angle, then re-weight both feet to regain grip and ride away. Sliding is a deliberate friction brake, but a good powerslide keeps most of its speed. | CityLegends powerslide guide; Gesmer weighting/un-weighting; Andymantell `powerslide` longboard game design notes |
| **Ollie & landing are impulsive** | Elite ollies show a propulsive vertical GRF peak ≈ 2.22 body weight; landing from just 45.7 cm produces a 4.74 BW impact peak in the first 30–80 ms. Leg/ankle cushioning and crouch depth matter. | Frederick et al., *J. Appl. Biomech.* 22(1):33 (2006); “Lower limb force, power and performance in skateboarding” (ISBS 2007); metatarsal cushioning FEM study (2024) |
| **Balance is an inverted pendulum** | Fore-aft/lean balance on a manual or a grind needs continual micro-corrections; errors grow faster than linear if uncorrected. | Standard inverted-pendulum balance model (applied in `src/balance/ManualSystem.ts` and `src/grinding/GrindSystem.ts`) |

### Arcade-skate-game lesson: Tony Hawk flow

The user-facing reference for *feel* is Tony Hawk's Pro Skater: choices are tuned for continuous rolling momentum rather than simulation friction.

- **Camera rides behind direction of travel**, not rigidly behind the character's facing. After a 180 to switch/fakie the camera stays looking where you are going; air spins swing the view partway with the body; after a right-stick peek the view eases back behind the line quickly.
- **Skating does not require a push button.** In THPS, holding no button keeps a cruise; the left stick carves/spins, A ollies, X flips, B grabs, Y grinds, LB/RB spin, L/R triggers handle vert/manual, RT switches stance. GRIPTAPE emulates this on Xbox pads while keeping keyboard/mouse bindings intact.
- **Inputs are buffered and edges matter.** Ollie charge + buffer, trick windows, manual flick up-then-down, and auto-landing assistance keep the line alive.
- **Flow is preserved across tricks.** Carve → powerslide → air spin → landing → manual should feel like one continuous motion, not a series of stops.

---

## 2. What was changed in GRIPTAPE

### 2.1 Momentum-preserving grip (`src/movement/SkateController.ts`)

The old lateral-grip step decayed the constraining velocity component `vL *= exp(-gripRate·dt)` and rebuilt the velocity. That is energy-dissipating in the *body* frame: whenever yaw outran the grip, speed decayed exponentially. At full powerslide steer this scrubbed ~80% of speed in ~0.6 s.

The new ground-motion model still computes `vF`/`vL` and applies lateral grip (so slip, drift angle and carving arcs still emerge naturally), but it remembers `speedBeforeGrip` and blends the post-grip magnitude back toward it:

- normal carve redirect: **99%** of pre-grip speed retained per step (rolling drag still applies below),
- powerslide redirect: **96%** (the drift intentionally scrubs a little extra through `powerslideDecel` and `powerslideMaxSlideAngle`).

Real speed loss now comes only from physically meaningful places: rolling drag, powerslide friction, braking, wall contact, slopes and the speed clamp. This single change is what lets a 360 carve hold speed and makes the powerslide a controllable drift instead of a spin-out.

### 2.2 Progressive steering & carving arcs

- `steerSmoothed` moves toward the stick/key target at `steerResponseRate = 9 /s` (`src/movement/constants.ts`). Digital A/D no longer snaps from straight to full lock in one tick; keyboard carving becomes a progressive arc, and analog sticks stay smooth.
- `MOVEMENT.carveRate` rose from `2.35` → `3.1` rad/s and the high-speed falloff tightened (`carveHighSpeedFactor 0.54`, active from 7→16 m/s) so low-speed turns are responsive while top-speed control remains stable (matching lean-to-steer's speed sensitivity).
- `powerslideCarveFactor` rose `1.34` → `1.45`, `powerslideGrip` `0.55` → `0.82`, `powerslideDecel` `1.15` → `0.85`, `powerslideMinSpeed 2.6`. A held powerslide now turns ~190–230°/s and keeps >60% speed over 0.8 s at cruise.
- **Carve flow pump:** when grounded, not braking/sliding, steering above 25% and rolling 3–12 m/s, a gentle `carveFlowAccel = 0.42 m/s²` offsets rolling drag. Long linked carves keep their rhythm; pushing is still faster (`autoPushSpeed 8.6`, keyboard push cap 10.7 m/s), so pumping is a sustain tool, not free acceleration.
- **Braking:** `brakeDecel 6.8 m/s²` — strong enough to stop from 10.7 m/s in ~1.3 s and still clearly distinct from powerslide.

### 2.3 Transition pumping

Slope-aligned riding already receives tangential gravity; the extra carve pump on slopes was raised from `1.2` → `1.8 m/s²` (`pumpAccel`, requires `|steer| ≥ 0.2`). Carving across a bank, quarter transition or downhill road now visibly builds speed, approximating the weight/un-weight timing of real pumping in a control-light arcade way (we do not require a specific crouch/extend timing).

### 2.4 Lower rolling resistance & flow surface model

`MOVEMENT.rollResistance` dropped `0.10` → `0.085`; surface `rollDrag` values were rebalanced (concrete `0.09 → 0.065`, marble `0.055 → 0.04`, wood `0.075 → 0.055`, brick `0.17 → 0.12`, tile `0.085 → 0.06`, plastic `0.12 → 0.09`, asphalt `0.20 → 0.145`; dirt unchanged and slow). Coasting holds its line longer instead of feeling like riding through sand; asphalt is still clearly slower than polished concrete/marble, preserving district character.

### 2.5 Air spin for real 360s

- `airSpinAccel 15 → 20 rad/s²`, `airMaxSpin 7.2 → 11.0 rad/s`.
- A fully charged flat-ground ollie has ~0.67 s airtime; with acceleration and release damping this comfortably clears 360° both frontside and backside (QA measured 344° in air, snapped to a clean 360° landing, +450 each way), while a short tap still pops a simple 180 for switch landings.
- On gamepad, left stick past 50% emits the same `rotateLeft/rotateRight` actions as LB/RB, so spinning works with one stick exactly like THPS; Q/E remain the dedicated spin keys on keyboard.

### 2.6 Landing flow & secondary motion

- Landing keeps `landingSpeedKeep 0.985` on clean landings and snaps a residual rotation to the nearest 180° inside the snap window; 180° landings become switch, 360° stays regular.
- Impact drives `landingCompression`, camera dip, rig spring bounce (`Spring1D`) and hand/torso inertia (`InertialLag3D`), with secondary motion derived from the biomechanics finding that landing forces spike in 30–80 ms. See [CHARACTER_RIGGING_RESEARCH.md](CHARACTER_RIGGING_RESEARCH.md).
- Clearing a combo has `landingGrace 1.35 s` and `comboBankDelay 1.15 s`, so landing into a roll-away or a quick manual keeps the line intact.

### 2.7 THPS-style Xbox gamepad flow (`src/input/InputManager.ts`, `src/movement/SkateController.ts`)

- **Auto-push:** while a gamepad is the active device (`InputSnapshot.gamepadActive` latches on pad activity until keyboard/mouse input) the controller keeps cruise speed up to `autoPushSpeed 8.6 m/s` when grounded and not braking, sliding or charging.
- **No dedicated push button:** RT is switch stance; LT is a manual hold in addition to the Up→Down flick; L3/R3 place/return markers.
- **LS / D-pad:** carve on ground, spin in air, balance on rails/manuals, and serve as trick modifiers.
- **X flips:** neutral/Left = Kickflip, Right = Heelflip, Down = Pop Shove-it, Up = 360 Flip (kickflip + shove-it), Down-Left = Varial Kickflip.
- **B grabs, Y grinds:** Y+↑ nosegrind, Y+↓ 5-0, Y+←/→ boardslide/crooked, neutral 50-50; grab modifiers Left = Melon, neutral/Right = Indy.
- **LB/RB:** fast spin left/right in air; powerslide/brake on ground.
- **Manual flick:** LS Up then Down emits `manual`; Down then Up emits `noseManual`. On gamepad the resulting manual is *latched* until the skater pops (A), brakes (RB), presses LB, bails or rolls off, emulating THPS's Up-Down manual without holding a direction.
- **Start/Back:** pause / challenges.

### 2.8 THPS-style follow camera (`src/camera/ThirdPersonCamera.ts`)

The third-person rig (toggle **P**, persisted as `griptape:cameraView`) now:

- follows a blend of body yaw and **velocity heading**: 88% travel on the ground, 72% in a manual and 20% in the air (`GROUND_FOLLOW_BLEND 0.88`, `MANUAL_FOLLOW_BLEND 0.72`, `AIR_FOLLOW_BLEND 0.2`); grinds and bails follow body yaw;
- smooths heading at `BODY_FOLLOW_RATE 7.2 /s` for a slightly lazy swing, with `POSITION_SMOOTH_RATE 14 /s`;
- auto-recenters after `AUTO_RECENTER_DELAY 0.32 s`; recenter runs at `3.4 /s` while rolling and `6.8 /s` while steering, airborne or above 5 m/s, and eases camera elevation back too;
- frames from `DISTANCE 4.2 m`, `PIVOT_HEIGHT 1.15 m`, `BASE_ELEVATION 0.285 rad`, looking 0.72 m ahead along the camera's travel heading (so switch/fakie still looks where you are going) and placing the skater in the lower third.
- First person remains the default; P switches both ways at any time, and replays record whichever camera is active.

---

## 3. Tuning map

| File / symbol | Role | Current value(s) |
|---|---|---|
| `src/config/tuning.ts` `MOVEMENT.carveRate` | Base lean-to-steer yaw rate | `3.1 rad/s` |
| `MOVEMENT.carveHighSpeedFactor` / `carveHighSpeedSpeedMin/Max` | Speed-dependent steering stability | `0.54`, `7..16 m/s` |
| `MOVEMENT.lateralGrip` / `driftGrip` | How fast velocity aligns to heading | `11.5`, `4.0 /s` |
| `MOVEMENT.powerslideCarveFactor` / `powerslideGrip` / `powerslideDecel` | Powerslide turn authority, drift angle, scrub | `1.45`, `0.82`, `0.85 m/s²` |
| `MOVEMENT.powerslideMaxSlideAngle` / `powerslideMinSpeed` | Slip cap, minimum sliding speed | `0.7 rad`, `2.6 m/s` |
| `MOVEMENT.airSpinAccel` / `airMaxSpin` | Spin spool-up and cap | `20 rad/s²`, `11 rad/s` |
| `MOVEMENT.brakeDecel` | Strong controlled stop | `6.8 m/s²` |
| `MOVEMENT.rollResistance` + `SURFACE_DEFINITIONS[*].rollDrag` | Coasting character per surface | `0.085` + concrete `0.065`, asphalt `0.145`, … |
| `src/movement/constants.ts` `steerResponseRate` | Progressive steering | `9 /s` |
| `carveFlowAccel` / `carveFlowMaxSpeed` | Sustain speed through linked carves | `0.42 m/s²` under `12 m/s` |
| `pumpAccel` / `pumpMinSteer` | Downhill carve pump | `1.8 m/s²` above `|steer| 0.2` |
| `autoPushSpeed` | Gamepad auto-cruise target | `8.6 m/s` |
| `src/movement/SkateController.ts` redirect blend | Momentum kept when grip realigns velocity | `0.99` carve / `0.96` powerslide |

---

## 4. Measured results (post-change)

From the automated browser QA suites against the production preview (`e2e/qa-gameplay.spec.ts`, `e2e/qa-gameplay-findings.spec.ts`, `e2e/gamepad-thps.spec.ts`):

| Behaviour | Result |
|---|---|
| Push 3 s | **10.35 m/s**, 18.4 m travelled; HUD 37 km/h |
| Coast 1.5 s from 7.87 m/s | **8.21 m/s** remaining |
| Brake from 7.87 m/s | stop in **1.1 s** without reversing |
| Carve 0.6 s from 7.87 m/s | **7.13 m/s** (91% retained), −97° yaw, peak slip 17°, no slide state |
| Powerslide 0.8 s from 7.87 m/s | **4.91 m/s** (62% retained), −192.6° yaw, 39.2° peak slip, slide stays active |
| Flat full-charge ollie + Q/E held | 344° measured in air → clean **Frontside/Backside 360**, +450 pts, lands ground regular (QA F-01) |
| Short-spin 180 | clean 180 switch landing |
| Gamepad left-stick carve (auto-cruise) | **6.36 rad** yaw in 2.3 s (365°), speed 10.07 m/s with auto-push engaged |
| Gamepad powerslide 360 (LB + LS) | **7.06 rad** yaw in 1.7 s (404°), speed 3.67 m/s, sliding still true |
| Gamepad flat ollie 360 (A + LS) | clean **Frontside 360**, no bail |
| Combo chain Kickflip → Manual | mid ×2.0 → banked **511**, 2 tricks landed |
| Tutorial challenge HUD live progress | grind 1.81 s of 2.5 s target shows `progress = 1.81`; manual likewise |

These are deterministic `advance()` measurements; frame-to-frame feel still depends on render rate, and a human playtest on real hardware is recommended.

---

## 5. Known simplifications / next steps

- **No rigid-body truck/bushing simulation.** Lean-to-steer is represented by speed-dependent yaw rate plus smoothing, not a full multi-body truck model; speed wobble, bushing rebound and kingpin tuning are not simulated.
- **Grip redirect is energy-assisted.** Retaining 96–99% of pre-grip speed is a deliberate arcade choice to offset numerical scrub; it is not a statement that real urethane never loses energy while carving.
- **Pumping is automatic when carving down slopes.** Real pumping rewards timing; a future upgrade could couple crouch/extend timing (Space hold/release or stick weighting) to `pumpAccel` for a skill-based boost and add transition normal detection above flat banks.
- **Powerslide slide-out visuals** are driven by rig lean/board yaw offset; there is no separate four-wheel slip simulation or urethane sound tied to exact slip angle (powerslide SFX are event-driven by the `sliding` state).
- **Air rotation** is arcade-spooled with acceleration to a cap; angular momentum is not conserved through limb tuck/extend. Adding tuck (increasing spin rate, lowering max spin radius) would be a nice advanced-tech extension.
- **Board/character visuals** remain stylised (chibi third-person rider, simplified first-person arms/legs) — see the rigging research and limitations in `README.md` / `docs/QA_REVIEW.md`.

---

## 6. Sources

1. Kogelbauer, F., Koyama, S., Callan, D. E., Shinomoto, S. (2024). *Pumping on a half-pipe: physicists model a skateboarding skill* — [Physics World summary](https://physicsworld.com/a/pumping-on-a-half-pipe-physicists-model-a-skateboarding-skill/); [Nature Research Highlight 632, 479](https://www.nature.com/articles/d41586-024-02507-1); *Phys. Rev. Research* 6, 033132.
2. Exploratorium. [Skateboarding Tricks: Pumping for Speed](https://annex.exploratorium.edu/skateboarding/trick04.html).
3. Real-World Physics Problems. [Physics of Skateboarding — Pumping on a Half-Pipe](https://www.real-world-physics-problems.com/physics-of-skateboarding.html).
4. Gesmer, D. [How to Pump](https://www.ncdsa.com/HowToPumpByDanielGesmer.pdf) (NCDSA).
5. Wikipedia. [Pump (skateboarding)](https://en.wikipedia.org/wiki/Pump_(skateboarding)).
6. CityLegends. [How to turn on a skateboard](https://www.citylegends.io/blog/turn-on-skateboard).
7. Dartmouth Engineering. [Optimizing Skateboard Lean Steer Physics](https://digitalcommons.dartmouth.edu/cgi/viewcontent.cgi?article=1128&context=engs89_90).
8. *The skateboard speed wobble* — [HAL preprint hal-01369978](https://hal.science/hal-01369978/document).
9. *HUSKY: Humanoid Skateboarding System via Physics-Aware Whole-Body Control* — [Robotics: Science and Systems 2026](https://roboticsproceedings.org/rss22/p019.pdf).
10. Cal Poly. [Ackermann Steering Geometry Applied to a Skateboard Truck](https://digitalcommons.calpoly.edu/cgi/viewcontent.cgi?article=1075&context=imesp).
11. Frederick, E. C., Determan, J. J., Whittlesey, S. N., Hamill, J. (2006). *Biomechanics of Skateboarding: Kinetics of the Ollie* — [J. Appl. Biomech. 22(1):33](https://journals.humankinetics.com/view/journals/jab/22/1/article-p33.xml).
12. *Cushioning mechanism of the metatarsals during landing for the skateboarding ollie maneuver* (2024) — [PMC11070832](https://pmc.ncbi.nlm.nih.gov/articles/PMC11070832/).
13. *Lower limb force, power and performance in skateboarding* (ISBS 2007) — [University of Konstanz archive](https://ojs.ub.uni-konstanz.de/cpa/article/view/556).
14. Andymantell. [powerslide — browser downhill longboarding game design/physics notes](https://github.com/andymantell/powerslide).
15. Activision Support. *Tony Hawk's Pro Skater 1+2 — Xbox controls* (as summarized in [CHARACTER_RIGGING_RESEARCH.md](CHARACTER_RIGGING_RESEARCH.md)).

---

## 7. Chaining tricks — research and applied flow pass (2026-12-15)

Request: *"research best practice for improving the physics and skate flowing to make chaining tricks easier."* This pass keeps the momentum/physics model from §2–§6 and removes input-timing friction between tricks.

### 7.1 What the research says

| Best practice | Evidence / source | Applied in GRIPTAPE |
|---|---|---|
| **Forgive early/late inputs with short buffers, not mush** | Action-game input buffering guides: jump buffers ~100–150 ms, combat/combo link buffers ~200–300 ms; coyote time ~80–150 ms. “Do not buffer everything — buffer actions where an early press clearly means *do it next*.” Players remember dropped inputs more than fair failure. (Phaser coyote/buffering tutorial; Scylla input-buffering docs; Game Design King; Ignacio Meléndez; nomicon) | Dedicated `manualBufferTime = 0.26 s`, `grindBufferTime = 0.24 s`, `trickBufferTime = 0.18 s`; existing `jumpBuffer = 0.135 s`, `coyoteTime = 0.105 s` kept. Buffers only trigger in states that make sense (e.g., manual only on clean landing, queued flip only if enough air remains). |
| **THPS-style “trick storage”** | THPS speedrun mechanics guide: tricks can be entered before the next state is legal (≈20-frame wallride buffer; new trick can be input 3 frames after another and fires as soon as possible). GameFAQs THPS 1+2 manual discussion: buffer the manual input during the revert/landing rather than waiting for it to finish. | Flip/shove presses made while grounded, manualing or grinding are buffered and injected on the first airborne tick (so pop + trick together works); F buffers before landing / rolling onto a rail; manual/nose-manual presses buffer before touchdown. |
| **Trick queueing instead of dropping presses** | Fighting/action combo buffers queue the next attack during the current one’s active frames. THPS lets several flips/spins fill one jump; grind extensions chain without an ollie. | `TrickEngine` stores one queued follow-up flip/shove while a flip is active; it starts the same tick the active flip completes. A `timeToLand` estimate drops the queued trick when there is too little air to reach the late-catch threshold, so mashing on a tiny hop never queues a guaranteed bail. |
| **“More carrot, less stick” — reward clean, don’t slam near-misses** | Roll7 (OlliOlli World) interviews: the earlier games punished mistakes with a restart; World keeps basic play rewarding and layers perfect timing as extra score. OlliOlli 2’s manual addition is described as the key to chaining “wicked combos”. | Flips shortened so a tap ollie (~0.41 s) fits one flip and a full-charge ollie (~0.67 s) fits two; late-catch window completes flips ≥72% rotated at touchdown at 0.72× quality instead of a full bail. Genuinely early/incomplete flips still miss and bail, preserving risk. |
| **Generous combo link windows** | Fighting-game combo links use 200–300 ms buffers; THPS scoring rewards chaining multiple tricks/spins into one combo. | `TRICKS.comboInputWindow` widened 0.12 → 0.22 s for 360 Flip / Varial Kickflip partner presses. |
| **Natural entry points instead of precision-only gates** | THPS Y/Triangle near a rail grinds; OlliOlli World adds traversal mechanics to cover the entry point of combos; THPS3 grind/manual/lip branching. | Pressing F while rolling near a low rail/ledge now snaps on directly (ground grind entry + 0.24 s buffer), in addition to the existing air lock-on. |
| **Short, readable trick timelines** | Game-feel readability: animations must read at speed and not outlast the available window; OlliOlli World emphasises readability of the next action. | Flip durations reduced: kickflip/heelflip 0.40→0.30 s, shove 0.36→0.28 s, varial 0.43→0.34 s, 360 flip 0.50→0.42 s; catch quality span uses `catchWindow` 0.25 s. |

ARC Raiders adds a parallel lesson used in the companion pass: reactions should come from physical state and transitions should be forgiving enough to keep flow alive (see `docs/ARC_RAIDERS_PHYSICS_RESEARCH.md` for active-ragdoll bail and dynamic street props).

### 7.2 Concrete implementation

| Area | Change | Files |
|---|---|---|
| Flip timelines | Shorter durations above; `catchWindow 0.25`, `comboInputWindow 0.22`, `lateCatchMinProgress 0.72`, `lateCatchQuality 0.72`. | `src/config/tuning.ts` |
| Late catch | `TrickEngine.land(clean)` completes a flip at ≥72% progress with reduced quality instead of marking it missed/failed; earlier flips still bail. | `src/tricks/TrickEngine.ts` |
| Flip queue | One follow-up flip/shove can be stored while a flip is active; starts immediately when the active flip completes if `timeToLand >= duration * lateCatchMinProgress`. Queued follow-ups do not retroactively upgrade. Dropped on land/cancel/bail. | `TrickEngine.ts`; `SkateController` passes `timeToLand` computed from height/vertical velocity. |
| Pop + trick buffer | `SkateController` buffers `kickflip`/`heelflip`/`shoveit` pressed while not airborne and merges them into the next air `TrickEngine` input; cleared by timeout/bail/grind. Enables same-tick pop+flip, manual→ollie→flip, grind pop→flip. | `SkateController.ts`, `constants.ts` |
| Buffered manual | Manual/nose-manual presses while airborne or grinding are buffered for 0.26 s; a clean landing consumes the buffer and starts the manual immediately (after player:land / trick completions, replacing the landing grace with manual accrual). Buffered jump takes priority. | `SkateController.ts` |
| Ground grind snap | `stepGround` checks the grind buffer against `GrindSystem.findEntry`; F while rolling near a low rail snaps on without an ollie. Shared `applyGrindModifiers` handles steer/manual/gamepad modifiers. | `SkateController.ts` |
| Balance authority | Left unchanged after a QA check showed stronger manual input overcorrected closed-loop test steering; balance remains readable rather than tuned harder. | `tuning.ts` |

Constants: `LOCAL.grindBufferTime 0.24`, `LOCAL.manualBufferTime 0.26`, `LOCAL.trickBufferTime 0.18` (`src/movement/constants.ts`).

### 7.3 Measured results

- **Two flips in one full-charge flat ollie** (Kickflip then queued Heelflip): both complete, combo lands clean, banked **436** points (×2.0). Previously the second press was ignored and late flips bailed.
- **Buffered land-into-manual**: Kickflip → buffered Manual entry on landing creates Kickflip + Manual entries; test banked **341** points with 2 tricks landed. Manual starts on the landing tick with zero extra button timing.
- **Same-tick pop + flip** and **grind pop + flip** both start the flip on the first air step (unit + E2E).
- **Ground F snap** locks the North Rail plot (`plaza:plaza:rail:north-terrace`) from a rolling ground approach without an ollie.
- **Late catch**: a kickflip at ≥72% progress at touchdown lands clean at reduced quality; a far-too-late 360 flip still bails (QA rig visual test updated to trigger the bail with a much later start).
- Unit tests: `tests/tricks.test.ts` expanded (queue, late catch, wider combo window), `tests/movement-controller.test.ts` chains 8 new combo-flow tests; full Vitest 29 files / 559 tests pass.

### 7.4 Remaining opportunities

- Mid-grind trick switching (THPS grind extensions without popping) and revert-style landing branches are not implemented; F during a grind still pops out.
- Manuals still require balancing; there is no auto-balance assist toggle.
- Aerial trick chains are intentionally capped at one queued flip and one grab at a time (`maxActiveTricks = 8` contract slot remains).
- Queued flip fit uses a flat-ground/probe height estimate; on steep banks/landing on rails it can be slightly conservative.

### 7.5 Additional sources for §7

- Phaser. *Coyote Time & Input Buffering* — https://phaser.io/tutorials/game-mechanics/coyote-time-and-input-buffering
- Scylla Universal Game Framework. *Input – Buffering* — https://scyllaframework.com/docs/modules/input/input-buffering/
- Game Design King. *Input Buffering in Games: Why Early Presses Still Work* — https://gamedesignking.com/tricks/input-buffering/
- Nomicon. *Forgiveness* — https://nomicon.app/gameplay/forgiveness/
- Ignacio Meléndez. *Coyote Time and Input Buffering: The Platformer That Forgives* — https://ignarts.dev/blog/coyote-time-input-buffering
- Speedrun.com. *Mechanics Guide — Tony Hawk's Pro Skater* (trick storage/buffering, scoring, grinds) — https://www.speedrun.com/thps1/guides/1wg8v
- GameFAQs. *THPS 1+2 — reverting into manual / buffering* — https://gamefaqs.gamespot.com/boards/290136-tony-hawks-pro-skater-1-plus-2/78975785
- Activision Support. *Controls and Tricks in Tony Hawk's Pro Skater 1 + 2* (grind combos/extensions, flatland combos) — https://support.activision.com/tony-hawks-pro-skater-1-2/articles/controls-and-tricks-in-tony-hawks-pro-skater-1-2
- Kotaku. *We Asked A Tony Hawk's Pro Skater Master How To Combo Like A Beast* — https://kotaku.com/we-asked-a-tony-hawks-pro-skater-pro-how-to-combo-like-1845052154
- GameSpot. *Tony Hawk's Pro Skater 3: The Trick System* (revert into manual, branching) — https://www.gamespot.com/articles/tony-hawks-pro-skater-3-the-trick-system/1100-2810856/
- Whynow Gaming / CBR / Game Developer interviews with Roll7 on OlliOlli World flow state and accessibility — https://whynowgaming.com/olliolli-world-roll7-on-making-a-bigger-better-skateboarding-game/ ; https://www.cbr.com/olliolli-world-preview-roll7-interview/ ; https://www.gamedeveloper.com/design/the-history-of-i-tony-hawk-s-pro-skater-i-ollies-grabs-and-grinds
