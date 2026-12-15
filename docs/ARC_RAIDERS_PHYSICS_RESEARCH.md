# ARC Raiders-Inspired Physics — Research and What We Built

> Request: *"could we get physics like in arc raiders please"*.
> This note records what ARC Raiders actually does under the hood, why a literal port to a browser skate game is not possible, and which parts of its design philosophy were adapted for GRIPTAPE.

---

## 1. What ARC Raiders actually does

ARC Raiders (Embark Studios, Unreal Engine 5) is known for heavy, physical, emergent movement — especially its multi-legged ARC machines that stumble, brace, get knocked into walls and recover in ways that look unscripted.

| Technique | What Embark described | Source |
|---|---|---|
| **Everything is a physical entity** | ARC legged robots are physics-simulated bodies with joints and motors; bumping, shooting or launching them changes their motion. Emergent combat (e.g. a robot taking extra damage from being launched into a wall) comes from that physicality rather than scripted animation. | Martin Singh-Blom interview, 80.lv (2026-03-31): “The Magic of Machine Learning That Powers Enemy AI in Arc Raiders” |
| **Physics-based locomotion learned with RL** | Legged ARC locomotion is not animation clips or hand-tuned states; it was trained with deep reinforcement learning (PPO/SAC in MuJoCo/Isaac-style sims), then deployed in Unreal. Separate policy “brains” are selected by conventional behaviour trees. | GDC 2026 talk *Learning to Move: Physics-Based Enemy Locomotion in 'ARC Raiders'*; 4Gamer GDC 2026 coverage; Unreal Engine developer interview (2026-03-03) |
| **Style from adversarial imitation** | Raw RL walked but looked awkward. Animators made reference curves; a discriminator (adversarial imitation / AMP) rewarded motion that looked like the references. This took a team of 5–10 people and years. | 80.lv interview; GDC 2026 summary; Scientropic “Teaching characters to move” |
| **Forced cheats for playability** | Even in ARC Raiders the simulation is not pure: invisible corrective forces/penalties keep agents upright and moving when physics would topple them. | 80.lv interview; 4Gamer GDC coverage (“magic forces”); GameFused analysis |
| **Weighty player momentum tech** | Player movement uses semi-realistic momentum: downhill acceleration, uphill slow-down, speed-carrying slides/rolls, slide-roll animation cancels, recovery rolls that absorb heavy landings, grapple/zipline momentum transfer. | GameRant “ARC Raiders Hidden Movement Mechanics” (2025-12-24) |
| **Point-cloud perception & terrain** | Later locomotion used all-direction ray/point-cloud perception instead of a single top-down height grid, enabling tunnels/interiors. | GDC 2026 summary |

### Why we cannot literally replicate it in GRIPTAPE

- **No ML runtime or training budget:** ARC's locomotion is years of RL research + cloud training + neural inference on Unreal agents. GRIPTAPE is a static client-side Three.js + Rapier bundle with no backend, no GPU inference budget in a ~2 MB gzip target, and no team of ML researchers.
- **Different genre:** ARC Raiders is a third-person extraction shooter about heavy robots and emergent combat; GRIPTAPE is a flow skateboarder. The valuable part to borrow is the *philosophy* — weight, momentum, active physical reactions, and a world that reacts — not the robot gait controller.
- **Performance budget:** GRIPTAPE already targets an Intel UHD iGPU (~27–40 FPS in light post-optimization checks) and a 120 Hz deterministic fixed step. Full articulated Rapier ragdolls for the rider + dynamic rigid props would add draw calls, WASM bodies and non-deterministic physics for a visual payoff that can be produced more cheaply procedurally.

---

## 2. What we transferred into GRIPTAPE

### 2.1 Active-ragdoll bails (`src/animation/activeRagdoll.ts`, integrated in `RiderBody.ts`)

**ARC principle:** reactions should be driven by the physical state (velocity, impacts, ground contact), not canned playback.

- New deterministic angular rigid-body integrator for wipeouts: on bail entry it derives pitch/roll/yaw angular velocities from the skater's actual forward speed, lateral drift, fall speed and stance. Faster/lopsided falls tumble further and to the corresponding side.
- Above the ground it coasts with light angular drag; near the ground it is damped by friction, detects vertical-velocity bounce reversals and converts them into spin loss plus a damped body bounce spring.
- Limb “flop” springs react to angular speed and settle under damping, adding physically trailing sprawl to the arms and feet.
- Recovery eases all angles/springs back to neutral instead of snapping; the whole solver is allocation-free per frame, bounded, deterministic and safe for any render dt (clamped/sub-stepped).
- The existing landing torso spring and inertial hand/torso lag remain alongside it. Debug: `rig.getRagdollDebug()` / `__GT_DEBUG__.rig.getRagdollDebug()`; tests in `tests/active-ragdoll.test.ts` and `e2e/chain-flow.spec.ts`.

*Limit:* this is visual active-ragdoll motion layered on the authoritative controller, not a multi-body Rapier joint chain; contacts are approximated from the player's height/velocity rather than per-limb colliders.

### 2.2 Emergent physical street props (`src/physics/DynamicProps.ts`)

**ARC principle:** the world itself is physical and reacts — interactions should be emergent rather than authored animations.

- **56 simulated street props** across all five districts (29 traffic cones, 19 cans, 8 cardboard boxes), validated against the static Rapier world so they only spawn on clear, flat ground. Plaza gets a cone ring around the Sunburst Fountain and a can cluster near the spawn so skaters experience the physics in the first seconds.
- Lightweight deterministic mini rigid-body solver at the fixed 120 Hz step: gravity, linear + angular integration (quaternion), ground support height from orientation, bounce/restitution, surface friction, rolling coupling (cans roll far, boxes stop dead, cones tip/spin), sleep/wake and prop↔prop collisions with mass-weighted impulses (knocking one cone into a stack of cans produces a cascade).
- Skater contact treats the rider as a moving sphere (wider during bails): props are shoved out of overlap and receive momentum-scaled impulses, upward pop and off-centre torque; each solid hit fires a `bump` audio cue through `Game`.
- Rendering is **3 InstancedMeshes** (one per kind, merged vertex-coloured geometry, no shadow casters) = 3 draw calls total; update matrices only when physics is dirty. Debug: `__GT_DEBUG__.dynamicProps.getSnapshots()`; tests in `tests/dynamic-props.test.ts`, placement test against the real world, and `e2e/chain-flow.spec.ts`.

*Limit:* props collide with the ground and each other but not with static building meshes (they are clamped near city ground and speed-limited); they are intentionally non-blocking so hitting one never ruins a line. A future pass could feed them through Rapier dynamic bodies if the perf budget allows.

### 2.3 Weight, momentum and controlled chaos (already present + tuned further)

- Momentum-preserving carving, drift-style powerslide, slope/carve pumping and clean-landing speed retention from the natural-movement pass (`docs/NATURAL_MOVEMENT_RESEARCH.md`).
- New **chaining flow pass**: input buffers for manuals/grinds/flips, THPS-style queued follow-up flips, wider combo-link window, shorter flip timelines and a late-catch window reduce the “physics said no” feeling and keep momentum across tricks. Details and sources are in `docs/NATURAL_MOVEMENT_RESEARCH.md` §7.
- Like Embark's invisible corrective forces, GRIPTAPE keeps skill expression (balancing manuals/grinds, rotation alignment) but removes accidental failure at transition edges: buffered land-into-manual, F ground snap, same-tick pop+trick, and queued flips that only start if enough air remains to reach the late-catch threshold.

---

## 3. Verification

| Check | Result |
|---|---|
| `tests/active-ragdoll.test.ts` | 6/6 pass: neutral rest/reset, speed-dependent spin, lateral-drift side, bounce detection + limb flop, recovery to neutral, no re-trigger while held |
| `tests/dynamic-props.test.ts` | 5/5 pass: instanced spawn/rest, skater impulse/spin/pop/callback + settle, deterministic cone→can cascade, can vs box launch difference, default 56-prop city validation across 5 districts |
| `e2e/chain-flow.spec.ts` | 2/2 pass: pop+flip, queued double flip in one full-charge ollie (Kickflip + Heelflip banked 436), buffered land-into-manual combo (Kickflip+Manual 341), ground F snap onto North rail, props scattered (3 cans hit, speeds ~6.7 m/s), active-ragdoll bail active mid-spin and settled after recovery |
| Visual check | `test-results/shots/arc-props-before.png` / `arc-props-hit.png`: cones/boxes/cans render with vertex colours, instancing and correct grounding; knocked can tumbles onto its side |
| Performance | 3 extra draw calls, no shadow casters, sleeping prop loop is O(n) with an early-out when nothing is awake; unit tests show default world validation < 0.4 s once at load |

---

## 4. Sources

1. Unreal Engine. *Embark Studios build the award-winning ARC Raiders with Unreal Engine* (2026-03-03) — https://www.unrealengine.com/developer-interviews/embark-studios-build-the-award-winning-arc-raiders-with-unreal-engine
2. 80.lv. *The Magic of Machine Learning That Powers Enemy AI in Arc Raiders* (2026-03-31) — https://80.lv/articles/inside-the-magic-of-machine-learning-that-powers-enemy-ai-in-arc-raiders
3. GDC 2026. *Learning to Move: Physics-Based Enemy Locomotion in 'ARC Raiders'* — https://attend.gdcevents.gdconf.com/event/gdc-festival-of-gaming-2026/planning/UGxhbm5pbmdfNDM0MDg0Ng==
4. 4Gamer. GDC 2026 coverage of the ARC Raiders locomotion talk (Japanese) — https://www.4gamer.net/games/609/G060942/20260312064/
5. AI and Games Conference. *How We Taught the Robots in Arc Raiders to Move (Eventually)* — https://www.aiandgamesconference.com/schedule/how-we-taught-the-robots-in-arc-raiders-to-move-eventually/
6. Scientropic. *Teaching characters to move: machine learning in game animation* — https://scientropic.com/resources/machine-learning-in-game-animation/
7. GameRant. *ARC Raiders Hidden Movement Mechanics* (2025-12-24) — https://gamerant.com/arc-raiders-best-hidden-secret-movement-techniques-mechanics/
8. GameFused. *Arc Raiders ARC Machines: Offline AI Explained* — https://gamefused.com/arc-raiders-arc-machines-live-ai
