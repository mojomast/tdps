# Character Anatomy, Rigging & Physics-Driven Skating Animation — Research Brief

This brief collects established practice for building a believable human skater, rigging it for procedural skateboarding animation, and grounding the motion in real physics. It ends with the concrete changes made to GRIPTAPE (`ThirdPersonCamera`, `RiderBody`, `secondaryMotion`, `SkateController` tuning) and a production upgrade path.

---

## 1. Sources consulted

| # | Source | What it contributes |
|---|---|---|
| S1 | *Walking With Grace — IK Skeleton* (UMBC, Bailey) — https://userpages.umbc.edu/~bailey/Courses/Tutorials/IKSkeleton/IKSkeleton.html | Proportions first; mirrored left/right joint chains; slight pre-bend at knee/elbow so IK bends the right way; pole targets; feet IK handles stay outside the pelvis hierarchy; body moves relative to planted feet. |
| S2 | *Rigging guidelines* (FUTURE.STAGE) — https://futurestage.live/support/rigging-guidelines/ | Real-world character scale (~1.7–1.8 m); exact joint placement at anatomical landmarks; alignment between joint bend axis and mesh. |
| S3 | *How to Rig a Character for MotionBuilder* (Mocappys) — https://mocappys.com/how-to-rig-a-character-for-motionbuilder/ | Balance between realism and solver usability; joint landmarks (acromion, epicondyles, malleoli, styloid processes); spine 3–4 joints; fingers only if needed; test joints before weighting. |
| S4 | *Maya Body Rig Tutorial* (Render Factory) — https://www.renderfactorycgi.com/lessons-rigging/howrigabodycharacter | Bone-length ratios, joint pivot in the centre of limb volume, consistent local rotation axes, shoulder/hip offsets. |
| S5 | *How the procedural animation of the skateboarder works* — GRAIL devlog (Upakai) — https://upakai.itch.io/grail/devlog/734501/how-the-procedural-animation-of-the-skateboarder-works | Directly relevant procedural skater architecture: FABRIK IK legs from hips to board-parented feet, IK magnets (poles) for knees/elbows, Verlet particles for torso/hands to create inertia and overshoot, spring-damped pelvis bob on jump/landing, kinematic (not rigid-body) controller. |
| S6 | *IK, Foot Placement and Board Authority* + *Animation System* — Skate 3 clone architecture notes (DeepWiki) — https://deepwiki.com/chasmlol/skate3clone/4.3-ik-foot-placement-and-board-authority | Board authority: feet/hand IK targets are authored relative to the board (`OnBoard` targets) and solved with 2-bone analytic IK; toe/hand targets stored as compact locals; animation adapters blend states (manual, grabs, landings) with explicit landing-blend windows. |
| S7 | *How to Animate a Skateboard Ollie for a Game* (Player Motion) — https://playermotion.games/answers/how-to-animate-a-skateboard-ollie | Four animation beats (crouch → pop → level-out → landing); board must be its own moving object (tail pops before body rises, board is not glued to feet); feet return over bolts before wheels land; failure/bail states are part of feel. |
| S8 | *Biomechanics of Skateboarding: Kinetics of the Ollie* (Frederick et al., J. Applied Biomechanics, 2006) — https://journals.humankinetics.com/view/journals/jab/22/1/article-p33.xml | Measured vertical ground reaction peak ≈ 2.22 body-weight during the propulsive ollie phase; landing impact peaks ≈ 4.74 body-weight within 30–80 ms; landing is intentionally firm to stabilise. |
| S9 | *Lower limb force, power and performance in skateboarding* (SciELO, 2012) — https://www.scielo.br/j/rbce/a/dbKJJmKFdyYjcSNfjcpnyXb/?lang=en | Ollie sequence: squat → accelerate upward/extend torso/knees/raise arms → push tail with back foot → level with front foot → absorb landing by flexing trunk and legs; leg centre of mass rises ~55% more than total COM. |
| S10 | *Mechanical Engineering Journal* ollie multibody study — https://www.jstage.jst.go.jp/article/mej/8/5/8_21-00230/_pdf | Five mechanical stages; front foot separates first, rear foot drives the tail, both feet leave before tail contact; front foot catches/levels the deck; rear foot must rise quickly (>2.2 m/s in that model) to avoid killing height. |
| S11 | Cascadeur — *Center of Mass* & *Physics in Animation* — https://cascadeur.com/help/animation_pipeline/physics ; https://cascadeur.com/blog/general/physics-in-animation-or-when-classical-approach-is-not-enough | Center of mass follows a smooth/ballistic path while limbs move sharply; fulcrum/pivot forces determine balance and rotation; anticipation, separation/compensation and follow-through; in multi-contact poses COM projection should sit between support feet. |
| S12 | *Pro Skate Controller* product notes (Unity Asset Store) — https://assetstore.unity.com/packages/templates/packs/pro-skate-controller-skateboarding-physics-tricks-park-builder-419320 | Commercial procedural IK skating rigs expose weight/looseness, head steadiness, arm weight, weight shift, toe/heel pressure, upper-body inertia, trick wind-up/follow-through, and ragdoll bails — confirming secondary-motion parameters and IK-on-board as industry practice. |

---

## 2. Best-practice synthesis

### 2.1 Anatomy and proportions
- **Build at real-world scale** (metres; roughly 1.70–1.80 m adult) so gravity, camera height, IK reach, board size and physics speeds agree (S2, S3).
- **Use anatomical landmarks, not arbitrary points:** hip joint at the greater trochanter / femoral head, knee at the femoral epicondyles, ankle at the malleoli, shoulder at the glenohumeral joint below the acromion, elbow at the humeral epicondyles, wrist at the radial/ulnar styloid processes. Spine has 3–4 segments from sacrum to C7; the neck supports a head roughly 1/7.5–1/8 of body height (S2, S3, S4).
- **Useful adult ratios** (fraction of total height H): hip joint ≈ 0.53 H, knee ≈ 0.285 H, ankle ≈ 0.04 H, shoulder ≈ 0.82 H, elbow ≈ 0.63 H, wrist ≈ 0.49 H; shoulder width ≈ 0.23–0.26 H, hip width ≈ 0.17–0.19 H; upper arm ≈ 0.186 H, forearm ≈ 0.146 H, hand ≈ 0.108 H; thigh ≈ 0.245 H, shin ≈ 0.246 H, foot ≈ 0.152 H. Segment lengths within ~5–10% of these read as "human"; bigger departures read as chibi/cartoon.
- **Pre-bend knees and elbows slightly** so analytic IK chooses the correct bend direction, and supply explicit **pole targets** (forward/outward for knees, back/outward for elbows) (S1, S5).
- **Style can exaggerate silhouette** (hoodie volume, cap, sneaker chunk) without breaking the underlying joint chain — keep the landmarks correct and exaggerate cloth/gear (S3).
- **Hands:** a simple palm + thumb + four finger groups (or relaxed curled mitt at distance) reads far better than open flat slabs; at rest, skater hands hang loose near the hips/behind the body rather than splayed forward (S3, S12).

### 2.2 Rig architecture for procedural skating
- **Procedural marker rig + two-bone analytic IK (or FABRIK)** is the pragmatic game solution: virtual targets for pelvis, shoulders, hips, feet, hands + knee/elbow poles, with limb bones solved per frame (S5, S6). This avoids needing dozens of hand-authored clips for every trick/combination.
- **Feet are owned by the board, body follows feet:** in on-board states, foot targets live in the board's local frame (front foot behind the front bolts, back foot on the tail side) and are solved through 2-bone leg IK from the pelvis. In push/walk/bail states targets blend to world/flat-frame positions (S1, S5, S6).
- **Board authority:** the board has its own transform, spin, flip and tilt timelines driven by gameplay, independent from the rider's centre of mass. Rider feet catch/level the board in the air and meet it before wheel contact (S6, S7).
- **Layered state blending:** drive pose weights from simulation state (push cycle, carve lean, crouch/charge, air tuck, trick flick/catch, grab, grind balance, manual lean, landing compression, bail) with damped blends and explicit landing windows, rather than snapping between clips (S5, S6, S7).
- **Spine counter-rotation:** hips/shoulders twist against each other in skate stance and during spins/grabs; head tries to stay level and look toward travel/landing (head stabilisation / "head steadiness") (S12).
- **Pole vectors must be animated too:** knees lead the direction of travel/landing; elbows flare out/back during push and crowd in during grabs (S1, S5).

### 2.3 Physics-based natural motion (within a game rig)
- **Center of mass (COM) obeys smooth ballistic motion; limbs can be sharp.** The whole skater+board COM follows gravity and momentum, while arms/legs/torso accelerate around it (S11). In a game controller the "root" trajectory is the authoritative kinematic capsule; soft parts should lag/overshoot around it.
- **Secondary motion from damped springs / Verlet particles:** let shoulders, torso and hands trail behind acceleration and overshoot when drive stops. GRAIL uses Verlet particles constrained to shoulders/hands; commercial skater rigs expose arm weight/inertia and follow-through sliders (S5, S12). A spring-damper (`a = k(target − x) − c·v`) with semi-implicit integration is sufficient and deterministic.
- **Pelvis/torso spring on landing:** compression is not instantaneous; the torso sinks after impact, overshoots slightly and recovers. Peak real landing loads are ~4.7× body weight within 30–80 ms (S8), so landing should visibly cost the legs/torso (deep knee bend, torso dip, arms out).
- **Ollie timing is counter-intuitive:** crouch (unloading) → explosive extension + rear foot snaps tail → front foot lifts first and slides forward to level the board → both feet leave before/around tail contact → front foot catches/levels → feet return over bolts before wheels touch → knees/trunk absorb (S7, S9, S10). Peak pop force ~2.2× body weight; leg COM rises ~55% more than total COM.
- **Full active ragdoll is usually reserved for bails**, not on-board skating: a balanced skater is an active controller keeping COM over the support base (between feet/board), which is why games use kinematic/assisted controllers for riding and switch to ragdoll/physics for falls (S5, S12).
- **Inertial coupling with the board:** steering comes from leaning the COM and counter-rotating shoulders; carving feels like a coordinated ankle/knee/hip/trunk roll. The more the visual rig leans and counter-rotates with real yaw rate/steer input, the more weight the controller appears to have.

### 2.4 Third-person camera for a skater
- Frame the skater in the **lower third / centre** with the travel path visible ahead; keep the horizon near the upper third so upcoming stairs, rails and gaps are readable.
- Use a **spring arm / sphere-cast orbit** around shoulder/chest height at ~3.5–4.2 m, with mouse orbit, gentle auto-recenter behind travel heading after a short idle delay, and collision pull-in.
- Keep field of view stable (~75–85° base) with a modest speed widening; never roll through kickflips. Small steer roll and landing compression are enough.
- On first-person ↔ third-person cuts, snap both rigs to the current pose and camera target instead of interpolating through geometry.

---

## 3. How GRIPTAPE applies this

> **Update — Terry rider model.** The procedural chibi hoodie skater described in the
> "Already implemented" list below has since been replaced by the **Terry** character from
> the supplied `Terry-Revised.blend`: a continuous illustrated face/neck/chest surface
> (baked to head + torso colour atlases) plus segmented jeans, sneakers, plaid sleeves and
> hands re-pivoted onto the procedural IK skeleton. `RiderBody` keeps the two-bone IK, deck
> anchors, secondary springs, active-ragdoll bails and first/third-person framing, with
> bone lengths and joint offsets taken from Terry's armature and FP look-down framing tuned
> (hip shift, outward-bowed FP knee pole, slimmer leg girth, cream sneaker-instep plugs).
> Model pipeline, mesh table and regeneration steps: `src/player/terry/README.md`. The
> research notes below remain the rationale for the rig and animation architecture.

### Already implemented (Wave 1 + polish)
- **Authoritative hybrid physics controller** (`SkateController`): 120 Hz fixed step, 5-ray footprint ground probing with slope normal smoothing, tangent gravity, momentum-preserving carve with speed-dependent steering, push cadence, braking, powerslide, buffered/charged ollie along blended normal, air spin angular velocity, coyote/jump buffer, aligned landings (π multiples → switch), impact bails, grind/manual balance, wall sweeps, auto-recovery. Simulation CPU ≈ 0.04–0.05 ms/step.
- **Procedural rig** (`RiderBody`, `BoardModel`, `TrickAnimator`, `limbs.ts`):
  - two-bone analytic IK for both legs and arms with pole vectors;
  - board-local foot anchors (front/back foot positions on the deck, follow the board's quaternion in air);
  - state-driven pose weights: push cycle, carve lean, crouch/charge, pop, air tuck, flip/heelflip/shove flick, catch pulse, Indy/Melon grab hand placement, grind stance/sway, manual/nose lean, landing compression, bail tumble;
  - separate procedural board with trucks, wheel spin, articulated front hanger, 7-ply deck, original liveries;
  - regular/goofy/switch stance handling.
- **First-person framing fixed**: torso shell hidden in FP, sleeves tuck out of view under steep look-down (with hysteresis), slimmer FP leg mesh cross-section, camera collision anchor at chest height (1.15 m) so pull-in never drops the camera inside the legs, deeper pitch limit (−1.36 rad) so looking down reveals the deck, shoes and bolts.
- **New physics-based secondary motion** (`src/animation/secondaryMotion.ts` integrated in `RiderBody`):
  - `Spring1D` torso landing spring: landing compression injects a downward impulse; the torso dips/overshoots and settles, absorbing impact a beat after the feet;
  - `InertialLag3D` hand lag: world velocity changes are converted into heading-local acceleration and drive damped hand targets opposite the acceleration (hands trail when pushing/braking, swing forward under deceleration/landing) with reach-safe clamping;
  - torso pitch/roll inertia from longitudinal/lateral acceleration (lean into acceleration, rock back under braking/turning);
  - critically damped spring integration with sub-stepping, bounded, deterministic.
- **New third-person camera** (`src/camera/ThirdPersonCamera.ts`):
  - spring-arm orbit around the upper body (4.05 m, 0.255 rad elevation), look-ahead along heading, skater sits slightly low for terrain readability;
  - sphere-cast wall collision + ground probe; smooth zoom-in and eased zoom-out;
  - mouse/right-stick orbit with elevation clamps and auto-recenter behind heading after 1.25 s of no look input while rolling;
  - speed FOV (bounded 67–97°), subtle steer lean and landing shake controlled by `motionIntensity`/`cameraRoll`; ignores board flip/shove angles;
  - **toggle with `P`** (or `window.__GRIPTAPE__.setCameraView('first'|'third')`), persisted as `griptape:cameraView`; both modes share one PerspectiveCamera so switching snaps cleanly. Replays record whichever camera was active; follow replay hides the rig for a recorded first-person view and shows the full third-person skater when recorded in third person.
- **Anatomical/stylistic refinements**: head-to-body ratio reduced (~7 heads) for third person, ribbed sleeve cuffs, relaxed first-person hands moved wider/lower into the bottom corners, and slimmer first-person leg cross-sections.

### Remaining gaps vs. best practice (production upgrade path)
1. **Skinned mesh over a real skeleton** (Blender + Rigify / Mixamo / custom DCC pipeline): one continuous hoodie/pants mesh with smooth weights, twist bones in forearms/thighs, corrective shapes at shoulders/knees. Current model is segmented primitives with overlapping joints — good for procedural IK and performance, less refined at elbows/knees.
2. **Articulated finger hands:** current hands are a static hand mesh with a thumb silhouette; production would use 3 joints × 5 fingers per hand driven by grip presets (relaxed, fist, grab, push).
3. **Toe/ankle foot roll:** feet currently rotate as rigid blocks; add a toe hinge (ball-of-foot bend) and ankle roll on push/carve/landing.
4. **Active ragdoll bails:** currently procedural tumble + separated board; a real passive ragdoll for the rider (with spring-powered get-up blend back to the IK rig) would improve bail physicality.
5. **Full COM-driven weight shift on the board:** move the controller's carving response closer to inverted-pendulum lean + lean-steer coupling (lateral acceleration feeding yaw and board roll), validated with telemetry/player tests.
6. **More biomechanically exact ollie phases:** separate tail-snap, front-foot lift/slide, catch and landing-cushion timing driven by charge/pop strength; current timing is a readable approximation.
7. **Motion-captured reference clips** for push/pump/bail layered with procedural IK (hybrid mocap + IK as in Skate 3) to capture subtle weight shifts and timing beyond hand-tuned curves.

### Practical implementation references for the upgrade
- Rig & weighting: Blender Manual (Armature, Automatic Weights, IK constraints) and Rigify metarig; export glTF with embedded skins; Three.js `SkinnedMesh` + `Skeleton` + `Bone`.
- Retargeting / mocap: Mixamo or Rokoko/Plask for skate reference; bake to a ~52-bone humanoid skeleton; drive feet/hands with IK overrides on top of clips.
- Physics: Rapier joints (spherical/revolute) with motors + limits for an active ragdoll; keep the kinematic controller as the authority and use ragdoll only on bail, blending back with pose matching.
- Validation: automated foot-slide error, knee/elbow hyperextension checks, COM-over-support metric, landing-impact vs. compression curves, and third-person silhouette screenshots per state.

---

## 4. References (links)
1. https://userpages.umbc.edu/~bailey/Courses/Tutorials/IKSkeleton/IKSkeleton.html
2. https://futurestage.live/support/rigging-guidelines/
3. https://mocappys.com/how-to-rig-a-character-for-motionbuilder/
4. https://www.renderfactorycgi.com/lessons-rigging/howrigabodycharacter
5. https://upakai.itch.io/grail/devlog/734501/how-the-procedural-animation-of-the-skateboarder-works
6. https://deepwiki.com/chasmlol/skate3clone/4.3-ik-foot-placement-and-board-authority
7. https://playermotion.games/answers/how-to-animate-a-skateboard-ollie
8. https://journals.humankinetics.com/view/journals/jab/22/1/article-p33.xml
9. https://www.scielo.br/j/rbce/a/dbKJJmKFdyYjcSNfjcpnyXb/?lang=en
10. https://www.jstage.jst.go.jp/article/mej/8/5/8_21-00230/_pdf
11. https://cascadeur.com/help/animation_pipeline/physics ; https://cascadeur.com/blog/general/physics-in-animation-or-when-classical-approach-is-not-enough
12. https://assetstore.unity.com/packages/templates/packs/pro-skate-controller-skateboarding-physics-tricks-park-builder-419320

---

See also: [NATURAL_MOVEMENT_RESEARCH.md](NATURAL_MOVEMENT_RESEARCH.md) for the skateboard flow/turning/pumping/powerslide physics research and the tuning applied in `SkateController` and `tuning.ts`.
