# GRIPTAPE

**[Play in your browser](https://mojomast.github.io/tdps/)** · Select **Hunted** on the title screen for the CIA chase.

### Skateboarding through Marisol Bay at golden hour — first or third person.

[![Three.js](https://img.shields.io/badge/Three.js-r187-000000?logo=three.js&logoColor=white)](https://threejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![Rapier](https://img.shields.io/badge/Rapier-0.21-FF5A1F)](https://rapier.rs/)
[![Vitest](https://img.shields.io/badge/Vitest-1005%20passing-2ea44f?logo=vitest&logoColor=white)](#testing--quality)
[![Playwright](https://img.shields.io/badge/Playwright-e2e-2EAD33?logo=playwright&logoColor=white)](#testing--quality)
[![WebGL2](https://img.shields.io/badge/WebGL-2-blue)](#architecture)

![GRIPTAPE title screen — Terry skating over Marisol Bay](docs/media/title.webp)

**GRIPTAPE** is a browser skateboarding game about speed, flow and creative lines in a golden-hour coastal city. Push, carve, ollie, flip, spin, grab, grind, manual and bank combos across five connected districts — in **first person**, or in a THPS-style **third-person follow camera**. It is built with Three.js, TypeScript, Rapier and the Web Audio API, and needs no backend, API keys or accounts.

Your skater is **Terry** — plaid flannel, black tee, jeans, white sneakers and a backwards ivory cap — a fully textured 3D character baked from the supplied `Terry-Revised.blend` and driven by the procedural IK rig in first person, third person, replays and bails.

The original **Free Skate** game remains intact, and the title screen also opens **OPERATION KICKFLIP**: *LAND TRICKS. SAVE AMERICA.* — a satirical action expansion with a 15-mission campaign, 36 fictional arcade weapons, a 3D garage and weapons workbench, bosses and five extra modes.

> **Status:** playable production build. `npm run verify` passes (type-check, **38 test files / 1005 tests**, production build); Chrome end-to-end suites cover flows, cameras, gamepad, combat and the rig. Known rough edges are listed under [Verified limitations](#verified-limitations).

**Jump to:** [Highlights](#highlights) · [Quick start](#quick-start) · [Screenshots](#screenshots) · [The rider: Terry](#the-rider-terry) · [Game modes](#game-modes) · [The city](#the-city) · [Controls](#controls-default) · [Architecture](#architecture) · [Testing & quality](#testing--quality) · [Assets & attribution](#assets--attribution) · [Verified limitations](#verified-limitations) · [Documentation](#documentation)

---

## Highlights

- **Flow-first skate physics at 120 Hz** — momentum-preserving carving, progressive steering, drift-style powerslides, downhill pumping, slope gravity, charged ollies/nollies, coyote time, jump buffering, fast air spins that complete real 360s, impact-aware landings, switch-stance 180s and automatic bail recovery. Research and measurements: [docs/NATURAL_MOVEMENT_RESEARCH.md](docs/NATURAL_MOVEMENT_RESEARCH.md).
- **Chain-friendly trick system** — 24 tricks, one queued follow-up flip per air, a 220 ms combo-link window for 360 Flips and Varial Kickflips, a 72% late-catch window that lands near-complete flips at reduced quality instead of bailing, grab-to-flip and manual/grind pop-outs, and landing straight into a manual keeps the combo alive.
- **Two cameras, one button** — press **P** to cut between the first-person head camera and a THPS-style spring-arm follow camera. Replays preserve whichever camera you used; orbit and free replay cameras always show the full third-person Terry model.
- **Terry, the playable rider** — a 58,592-triangle, 15-part illustrated character extracted offline from `Terry-Revised.blend` (two baked 2048² colour atlases + limb illustrations), re-pivoted onto the procedural two-bone IK skeleton. Push, carve, crouch, tuck, kickflip, grab, grind, manual, landing and bail poses all move the real model. Details: [The rider: Terry](#the-rider-terry) and [src/player/terry/README.md](src/player/terry/README.md).
- **Skateboarding, unofficially weaponized** — **OPERATION KICKFLIP** layers six modes, a 5-chapter / 15-mission campaign, five multi-phase bosses, 36 fictional weapons, 120 modular attachments, an in-world garage hub, a full-screen interactive 3D Weapons Workbench, eight trick/combat modules and five style abilities onto the same 120 Hz skate controller.
- **ARC Raiders-inspired physicality** — active-ragdoll bail tumbles driven by real velocity/bounce/friction with limb flop springs, plus 56 dynamic street props (cones, cans, cardboard boxes) that scatter, roll, bounce and knock each other over when you plow through them.
- **Five connected districts in Marisol Bay** — Embarcadero Plaza, Tidewater Skatepark, Dockyard Works, Marigold Street and Coral Bay Boardwalk: 25 challenges, gaps, rails, ledges, bowls, banks, collectible tapes and fast-travel.
- **Procedural audio** — layered physical skateboard sounds (wheel roll by surface and speed, tail pops, catches, landings, metal/concrete grinds, powerslides, wind, bails), district ambience and original synthesized music, plus combat-reactive tracks in Operation Kickflip.
- **No network assets** — every texture, model, sound and font ships inside the bundle. There are no API keys, accounts or third-party runtime services.

---

## Quick start

**Requirements:** Node.js 20+ (developed on Node 26) and npm.

```bash
git clone https://github.com/mojomast/tdps.git
cd tdps
npm install
npm run dev       # http://127.0.0.1:5173
```

Open the URL in a WebGL2-capable desktop browser (Chrome/Edge/Firefox/Safari). Click **START FREE SKATE** or press **Enter**. Click the game view to capture the mouse; **Esc** pauses and releases it.

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server at `http://127.0.0.1:5173` (HMR) |
| `npm run build` | Type-check (`tsc --noEmit`) + production bundle in `dist/` |
| `npm run preview` | Serve the production build at `http://127.0.0.1:4173` |
| `npm run test` | Vitest unit + integration suite (38 files, 1005 tests) |
| `npm run test:e2e` | Playwright browser suites (system Chrome; starts the dev server if needed) |
| `npm run typecheck` | Strict TypeScript check only |
| `npm run verify` | Type-check → unit tests → production build |

**First 30 seconds:** roll with **W**, carve with **A/D**, hold and release **Space** to ollie, and try a kickflip (**left click**) on the way to the fountain. Press **P** any time to see Terry and the follow camera.

> **Integrated GPU?** Switch **Settings → Quality → Low/Medium**. Low disables sun shadows. See [Verified limitations](#verified-limitations) and [docs/PERFORMANCE.md](docs/PERFORMANCE.md).

---

## Screenshots

| First person | Third person |
|---|---|
| ![First-person view pushing through Embarcadero Plaza with Terry's plaid sleeves and hands in frame](docs/media/first-person.webp) | ![Third-person follow camera trailing Terry toward the Sunburst fountain in Embarcadero Plaza](docs/media/third-person.webp) |

### Terry in motion

![Terry mid-kickflip, board flipping beneath his white sneakers](docs/media/terry-kickflip.webp)

| Indy grab | Goofy-stance balance |
|---|---|
| ![Terry tucked into an Indy grab with his free arm raised](docs/media/terry-grab.webp) | ![Terry balancing on the board in goofy stance](docs/media/terry-goofy.webp) |

### OPERATION KICKFLIP

| Mode select | Player garage | Weapons Workbench |
|---|---|---|
| ![OPERATION KICKFLIP mode select — Free Skate, Operation Kickflip, Freedom Run, Last Board Standing, Trick or Die, Sandbox](docs/media/operation-mode-select.webp) | ![The in-world player garage hub](docs/media/operation-garage.webp) | ![The interactive 3D Weapons Workbench with a 3D weapon preview and arsenal list](docs/media/operation-workbench.webp) |

---

## The rider: Terry

The player model is **Terry**, a 3D character built from illustrated views and supplied as `Terry-Revised.blend` (Blender 4.5 LTS, `Terry | Pose rig`, 17 bones). GRIPTAPE extracts, bakes and packs that model for the web:

- **Geometry** — 15 parts, **58,592 triangles / 32,792 vertices**: a continuous face/neck/chest surface split along a neck ring into head and torso, a separate backwards cap brim, and segmented plaid upper arms, forearms, hands, jeans thighs, shins and white sneakers. Limbs are re-pivoted onto bone-aligned joint frames; the torso/head keep a 1.417 m skull-base pivot and 0.80 m hip-centre origin.
- **Textures** — **25 bundled images (~1.45 MB)**: the source's five-UV-map, attribute-mixed continuous material is baked in Cycles to two 2048² colour atlases (head + torso, shipped as WebP), and the limb meshes keep their illustration + `inferred reverse` strip textures. In the browser, materials start on average-colour fallbacks and stream the images through `THREE.TextureLoader`; headless node tests never touch the DOM.
- **Animation** — the same procedural two-bone IK skeleton as before, retuned to Terry's armature (upper arm 0.262/0.261 m, forearm 0.260/0.254 m, thigh 0.328/0.329 m, shin 0.333/0.334 m; ankle pivot 0.139 m above the sole). Every pose state drives the real model:

![Eight-panel gallery of Terry poses: idle balance, push, crouch/charge, ollie air, kickflip, Indy grab, grind balance and bail tumble](docs/media/states.webp)

- **First person** hides the torso, head and cap and frames the plaid sleeves, hands, jeans and sneakers; when you look straight down, the arms tuck away (with a hysteresis fade threshold) and the knees bow outward so the deck, both shoes and the sneaker tongues stay readable. In third person and replays you get the full silhouette, including the cap brim and head look-around.
- **Customization note:** clothing colour swatches in **Customize** persist and tint the 2D skater poster, but Terry's baked flannel, jeans, sneakers, cap, skin and hands keep their illustrated colours. Deck, grip, wheel and deck-graphic choices still restyle the 3D skateboard.

**Regenerate from the `.blend`** (Blender 4.5 LTS + Python 3 with Pillow):

```bash
# 1. Extract, decimate, bake colour atlases, re-pivot limbs (~1 min, Cycles CPU)
blender --background "Terry-Revised.blend" --python scripts/terry/export_terry.py -- --out ./terry_export
# 2. Compact draw groups, convert textures, emit terryGeometry.ts + terryTextures.ts
python scripts/terry/pack_terry.py --export ./terry_export
```

The pipeline is deterministic (re-running reproduced the same 25 textures byte-for-byte and the same mesh data). Full file map, coordinate conventions and runtime API: [src/player/terry/README.md](src/player/terry/README.md).

---

## Game modes

### Free Skate (original game)

The full original experience: first/third-person skating, 24 tricks, grinds, manuals, 25 challenges, collectibles, progression, customization, session markers, replays, tutorials and the five districts — no enemies or combat. Free Skate keeps the classic mouse trick controls (left click Kickflip, right click Heelflip, middle click Pop shove-it).

### Hunted

**Combat effects:** Hunted and Operation Kickflip feature exaggerated arcade gore, flying chunks and blood splatter. In Operation Kickflip, the crosshair displays damage numbers, `BLOCKED` or `KO!` on contact.

Terry starts each Hunted run with **12 shots and 6 throws**. In Operation Kickflip, he gets a **50% ammo capacity bonus** on each loadout, rounded up.

Pick **Hunted** on the title screen. Terry has 60 seconds to shake his plainclothes CIA tail in Marisol Bay. Push off to start. Three grabs end the run. Keep moving, break contact during a grab, or land an ollie over an agent. More agents join every 15 seconds. The radar shows nearby pursuers and the teal pulse radius.

| Keyboard | Gamepad | Arcade move |
|---|---|---|
| **Left click** / **T** | L3 | Double-barrel shotgun — arcade knockback in the camera direction |
| **Hold right click** / **V** | Hold Back | Molotov cocktail — preview the arc, then release to throw |
| **R** | R3 | Pulse — an expanding shockwave all around Terry |

Aim with the mouse or right stick. Terry carries the shotgun in both hands and switches to a bottle during the throw. A dotted arc shows the flight path and a gold ring marks the landing. Flips (**J/K/L**) and grabs restore one spent item charge, prioritizing the shotgun. Clean landings speed up pulse recovery. Hunted starts in third person; **P** switches cameras. **Esc** pauses the run. The result screen shows survival time, agents repelled and remaining lives.

![The twelve plainclothes agent outfits, from a varsity jacket and a tourist shirt to a courier bag and a hoodie](docs/media/hunted-agents.webp)

### OPERATION KICKFLIP

A satirical action expansion: the fictional **Null Front** has outlawed skateboarding, and America's last hope is a skateboarder with 36 fictional arcade weapons, a garage full of questionable engineering and no respect for authority. Open it from the title screen; the original Free Skate mode remains untouched.

| Mode | What it is |
|---|---|
| **FREE SKATE** | Original skateboarding, challenges, tutorial and progression — no enemies or combat. |
| **OPERATION KICKFLIP** | 5-chapter, 15-mission campaign with briefings, radio banter, optional objectives, secrets, ratings and 5 multi-phase bosses (including Supreme Director Null's floating corporate fortress). |
| **FREEDOM RUN** | Endless downhill skyway course: a 32-segment descending ring high above Marisol Bay with seeded glowing gates, re-rolled difficulty every lap and escalating multipliers. |
| **LAST BOARD STANDING** | Arena survival waves with randomized upgrades between waves. |
| **TRICK OR DIE** | Combat power tied to constant movement and creative skating; standing still drains your Style Energy. |
| **SANDBOX** | Adjustable difficulty, infinite resources, physics modifiers and all gear unlocked. |

**Run pickups:** Skate through a floating weapon card to equip it for the current run. The cards draw from all 36 weapons, including gear you haven't unlocked yet. Arena cards refill after 15 seconds once you move away. Freedom Run gets fresh cards along the skyway each lap. Use the mouse wheel to cycle through your gear and pickups. Collecting a card doesn't change your saved garage selection.

**Hit feedback:** Direct hits on human opponents show a location and damage at the crosshair. Head, torso, arm and leg contacts have different reactions; leg hits briefly interrupt pursuit. Hunted uses directional recoil and recovery poses with its existing repel score.

**Operation controls:** skating stays the same; the mouse becomes fire/aim and flip tricks move to **J / K / L** (Kickflip / Heelflip / Pop shove-it).

| Input | Action |
|---|---|
| **LMB** / **RMB** | Fire / aim |
| **Wheel** | Cycle weapon |
| **R** | Reload |
| **1–5** | Abilities: Bullet Time, Freedom Overdrive, Eagle Vision, Gravity Vacation, The American Dream |
| **E** | Interact with garage stations |
| **H** | Garage hub |
| **M** | Mission map |

**Expansion features:** 36 weapons across 9 families, 120 modular attachments across 15 categories, 8 named trick/combat modules, 3 upgrade tiers per weapon, unique procedural 3D weapon models and SVG thumbnails, 10 Null Front enemy archetypes with readable telegraphs, 5 multi-phase bosses, pooled combat VFX, dynamic combat-reactive music (6 tracks), a skate-in garage hub with 10 stations, and a full-screen interactive **Weapons Workbench** with wooden bench, pegboards, CRT, orbit/zoom, raycast hotspots, split/overlay compare, undo/redo, presets, naming, randomize, restore defaults and 10 tabs (Paint Booth, Stickers, Charms, Collection and more). Full details: [docs/OPERATION_KICKFLIP.md](docs/OPERATION_KICKFLIP.md).

---

## The city

Marisol Bay is five connected original districts. Roll between them through signposted avenues (a 20–35 m ride), or fast-travel from the **Pause menu**.

| District | What to skate |
|---|---|
| **Embarcadero Plaza** | Sunburst fountain, 5-stair handrail, marble ledges, planters, banks, manual pads, kiosk and mural wall |
| **Tidewater Skatepark** | Quarter pipes, mini ramp/spine, flow bowl, funbox, pyramid, flat bars, manual pads and roll-in |
| **Dockyard Works** | Loading docks, container gap line, long industrial rails, catwalk and a giant gantry crane |
| **Marigold Street** | 8-stair hubba, slopes, storefronts, theatre marquee, parking structure, bus shelter and alley shortcut |
| **Coral Bay Boardwalk** | Downhill boardwalk sprint, long seaside rail, pier funbox, seawall ledges, arcade and sunset ocean |

---

## Controls (default)

### Keyboard & mouse — Free Skate

| Input | Action |
|---|---|
| **W** | Push / accelerate |
| **A / D** | Carve left / right (steer in air, correct balance in grind/manual) |
| **S** | Brake (hold **S** while popping for a nollie) |
| **Shift** | Powerslide (controlled drift: sharper carve, moderate scrub, keeps most of your speed) |
| **Space** | Hold to crouch & charge, release to ollie / pop out of a grind |
| **Mouse** | Look around (click the game to capture the mouse; **Esc** pauses) |
| **Left click** | Kickflip |
| **Right click** | Heelflip |
| **Middle click / B** | Pop shove-it (hold A or D while pressing for a frontside shove-it) |
| **Left click + Middle click** (quick) | 360 Flip |
| **Right click + Middle click** (quick) | Varial Kickflip |
| **Q / E** | Spin body left / right in the air (180 / 360 / 540) |
| **G** | Grab in the air (hold **G**; hold **A** for a Melon, otherwise Indy) |
| **F** | Lock onto a rail/ledge when near — in the air or by rolling up and snapping on from the ground *(A = Boardslide, D = Crooked, C = 5-0, X = Nosegrind at entry; default 50-50)* |
| **C / X** | Manual / Nose manual (hold; pressing C/X before landing buffers a manual so you can drop straight into it) |
| **N** | Switch stance |
| **T** | Place a session marker |
| **R** | Return to the active session marker |
| **V** | Replay the last seconds |
| **P** | Switch first-person / THPS-style third-person camera (persisted) |
| **Tab** | Challenges menu |
| **H** | Restart the interactive tutorial |
| **Backspace** | Skip the active tutorial (also a HUD button when the cursor is free) |
| **Esc** | Pause / release the mouse |
| **F3** | Toggle physics debug wireframes (development) |

### Replay controls

Press **V** to enter replay. **Space** play/pause · **R** restart · **1 / 2 / 3** follow / orbit / free cameras · **B** cycle speed (1× → 0.5× → 0.25×) · **← / →** scrub 2 s · **V** or **Esc** exit.

The overlay timeline supports click/drag scrubbing and buttons for camera/speed/restart/exit. In **orbit** camera use **WASD** to orbit, **Q/E** to zoom, or drag the mouse. In **free** camera use **WASD** to pan, **Q/E** down/up, and drag to look.

### Gamepad — THPS-style Xbox layout (standard mapping)

Controllers are detected automatically. Like THPS, **no push button is needed**: once the pad is active the skater auto-rolls at cruise speed (~8.6 m/s) until you use the keyboard/mouse again.

| Xbox input | Action |
|---|---|
| **Left stick / D-pad** | Carve on ground · spin in air (past 50% lean) · balance on grinds/manuals · trick/grind direction modifiers |
| **Right stick** | Free-look camera (eases back behind your direction of travel) |
| **A** | Ollie: hold to crouch/charge, release to pop out of a grind/manual |
| **X** | Flip tricks: neutral or Left = **Kickflip**, Right = **Heelflip**, Down = **Pop Shove-it**, Up = **360 Flip**, Down-Left = **Varial Kickflip** |
| **B** | Grab (hold; Left = Melon, neutral/Right = Indy) |
| **Y** | Grind: Up = Nosegrind, Down = 5-0, Left = Boardslide, Right = Crooked, neutral = 50-50 |
| **LB / RB** | Fast spin left / right in air · powerslide (LB) / brake (RB) on ground |
| **LT** | Hold manual (or flick LS **Up then Down** for manual; **Down then Up** = nose manual; gamepad manuals stay latched until you pop/brake/LB/bail) |
| **RT** | Switch stance |
| **L3 / R3** | Place / return session marker |
| **Start / Back** | Pause / Challenges board |

Hold a left-stick carve on the ground to carve 360s, add **LB** for a powerslide 360, and hold a direction in the air to complete clean 360 spins off a full-charge ollie. Bindings are defined in `src/input/bindings.ts` / `InputManager.setBindings` and persist locally. See [docs/NATURAL_MOVEMENT_RESEARCH.md](docs/NATURAL_MOVEMENT_RESEARCH.md) for the movement physics behind the handling.

---

## Architecture

**Stack:** [Three.js](https://threejs.org/) r187 (WebGL2, ACES tone mapping, PCF soft shadows) · strict TypeScript 5.9 · [Vite](https://vite.dev/) 8 · [Rapier 3D](https://rapier.rs/) (`@dimforge/rapier3d-compat` 0.21) for static world collision and spatial queries · Web Audio API for all SFX and music · Pointer Lock + Gamepad API · a DOM/CSS overlay UI. No backend, no API keys, no external runtime assets.

**Simulation model**

- **Fixed 120 Hz timestep** (`PHYSICS.fixedDt`) with an accumulator in `Game`, max frame dt 0.1 s; the board + rider are one controlled hybrid arcade body simulated by `SkateController`. Rapier holds static colliders only; ray/sphere queries give ground normals, wall collision, landing surfaces and out-of-bounds checks.
- **Presentation renders interpolated snapshots** between previous and current simulation states. Cameras, the Terry rig, board, VFX, audio and HUD never mutate authoritative state.
- **Coordinate conventions:** 1 unit = 1 m; +Y up; yaw 0 faces **−Z**; positive yaw turns left; forward = `(−sin yaw, 0, −cos yaw)`; right = `(cos yaw, 0, −sin yaw)`. Board local: nose −Z, tail +Z, up +Y, right +X.
- **Player rig:** `PlayerRig` = procedural skateboard (`BoardModel`) + `RiderBody` (Terry's 15 part meshes + cap-brim/sneaker-top plugs on procedural two-bone IK chains, `TrickAnimator` state blending, landing spring + hand inertia, active-ragdoll bails). `RiderBody.applyHeadVisibility()` hides torso/head/brim in first person; the same rig is reused in third person and replays.

**Source layout**

```
src/
  contracts/       shared TypeScript contracts & coordinate conventions
  config/          tuning.ts (physics/camera/board/interaction), districts.ts
  core/            typed EventBus, settings store, math utilities
  physics/         Rapier static world, queries, debug wireframes, DynamicProps (56 props)
  input/           InputManager, bindings (keyboard/mouse/gamepad), InputRecorder
  camera/          FirstPersonCamera + ThirdPersonCamera (shared PerspectiveCamera)
  movement/        SkateController + movement constants
  tricks/          TrickEngine + 24 trick definitions
  grinding/, balance/   grind/manual lock-in & inverted-pendulum balance
  world/           parametric obstacle kit, props, districts, world assembly
  player/          PlayerRig, RiderBody, BoardModel, PlayerMaterials, colors, textures
    terry/         Terry rider model: baked geometry, textures, runtime loader, README
  animation/       TrickAnimator, limbs (two-bone IK), secondaryMotion, activeRagdoll
  rendering/       materials, golden-hour lighting/sky, performance monitor, quality
  effects/         pooled VFX, particles, rings, speed lines
  audio/           procedural Web Audio SFX, ambience, music engine & tracks
  scoring/, challenges/, progression/, session/, replay/, tutorial/
  operation/       OPERATION KICKFLIP: campaign, combat, enemies, bosses, modes,
                   catalog/, models/, workbench/, ui/, viewmodel, audio, vfx, environment
  ui/              HUD, menus, screens, icons, format helpers
  Game.ts          integration & flow   main.ts  boot
scripts/terry/     Blender export + asset packer for the Terry rider model
docs/              research, contracts, architecture, performance, QA and media
e2e/               Playwright browser suites
tests/             Vitest unit & integration suites
```

**Developer hooks:** `F3` toggles collider wireframes. The browser console exposes `window.__GRIPTAPE__` (deterministic virtual input helpers, `advance`, `teleport`, `setCameraView`, `startReplay`, `getState`, …) and `window.__GT_DEBUG__` (scene, rig, controller, cameras, dynamic props, Operation subsystems) for debugging and automated tests. `npm run dev` hot-reloads; primary feel parameters live in `src/config/tuning.ts` (`PHYSICS`, `MOVEMENT`, `GRIND`, `MANUAL`, `TRICKS`, `SCORING`, `CAMERA`, `BOARD`, `INTERACTION`, `REPLAY`, `SURFACE_DEFINITIONS`).

---

## Testing & quality

```bash
npm run verify        # tsc --noEmit → vitest run → vite build
npm run test          # 38 Vitest files, 1005 tests (~5 s)
npm run test:e2e      # Playwright suites in system Chrome
```

- **Unit & integration (Vitest, node environment):** 38 files / **1005 tests** covering physics, movement controller, input (including THPS gamepad mapping), first/third-person cameras, the full player rig (board geometry, IK, planted feet, all pose states, Terry part meshes, first-person framing, determinism, disposal), secondary motion, active-ragdoll bails, dynamic props, tricks/queues/late catch, grind/manual balance, scoring, challenges, progression, replay, tutorial, rendering, audio helpers, performance guards, district structural/collision checks, world assembly, and Operation Kickflip catalogs/loadouts, combat/style/modes, enemies/bosses, campaign/progression, environment/destructibles, models/VFX, viewmodel/audio, UI helpers and workbench helpers.
- **Browser end-to-end (Playwright, system Chrome):** `e2e/smoke.spec.ts`, `flows.spec.ts`, `tour.spec.ts`, `camera-view.spec.ts`, `gamepad-thps.spec.ts`, `chain-flow.spec.ts`, `operation-kickflip.spec.ts`, plus the QA suites `qa-flows.spec.ts`, `qa-gameplay.spec.ts`, `qa-gameplay-findings.spec.ts`. Automated runs skip OS pointer capture (`navigator.webdriver` guard in `InputManager.requestPointerLock`) so headless Chrome never grabs the real cursor. See [docs/INTEGRATION.md](docs/INTEGRATION.md) for measured results.
- **Verified on this machine:** `npm run verify` passes; `e2e/smoke.spec.ts`, `e2e/flows.spec.ts`, `e2e/camera-view.spec.ts` and the `qa-gameplay.spec.ts` player-rig suite (35 rig meshes, reach errors 0, first-person look-down + replay checks) pass against Chrome with zero console errors after the Terry integration.
- **Performance target is hardware-dependent.** Simulation CPU is very cheap (0.03–0.05 ms per 120 Hz step); rendering is the bottleneck. On the headless Chrome test machine (ANGLE on an integrated Intel UHD GPU, 1440×900) the high preset measured roughly 22–40 FPS depending on district and background load; after pruning shadow casters, pooling the 13 accent PointLights down to 2–3 active per district and avoiding full material recompiles on quality switches, one lighter-load spot check measured ~27–40 FPS across the five districts (a later shortened pass under heavy shared-machine load measured 8.5–26.2 FPS). A 60 FPS cap was not confirmed on that integrated GPU; plaza high still draws ~1,210 calls. Use **Settings → Quality → Low/Medium** on integrated GPUs (`low` disables sun shadows). Dedicated gaming GPUs were not available in this environment. Full method and caveats: [docs/PERFORMANCE.md](docs/PERFORMANCE.md).

---

## Assets & attribution

- **Procedural runtime:** the city, skateboard, effects, UI graphics, music and sound effects are original and generated procedurally in code (Three.js geometry, code-drawn canvas textures, CSS, SVG icons, Web Audio synthesis). No stock art, sample packs or webfont downloads.
- **Terry rider model:** the playable character is extracted offline from the supplied `Terry-Revised.blend` — an illustrated multi-view fan-tribute model noted as such by its author. Its **25 textures** (two baked 2048² WebP atlases + 11 limb illustration PNGs + 12 `inferred reverse` strip PNGs) and **15-part geometry** (embedded as base64 typed arrays in `src/player/terry/terryGeometry.ts`) are part of this repository. Source pipeline: `scripts/terry/export_terry.py` + `scripts/terry/pack_terry.py`; details: [src/player/terry/README.md](src/player/terry/README.md).
- **No network assets at runtime:** every texture, model, sound and font ships in the bundle; GRIPTAPE makes zero network requests for art, audio, fonts or data.
- **Libraries:** [Three.js](https://threejs.org/) (MIT), [Rapier](https://rapier.rs/) (`@dimforge/rapier3d-compat`, Apache-2.0), [Vite](https://vite.dev/) (MIT), TypeScript (Apache-2.0). Development/testing: Vitest (MIT), Playwright (Apache-2.0).
- **Fonts:** bundled Anton via `@fontsource/anton` (SIL Open Font License 1.1), plus local system fallbacks.
- **Fiction:** GRIPTAPE, Marisol Bay, OPERATION KICKFLIP, the Null Front and all crew, brand and district names are original fiction. Any resemblance to your local spot is pure golden hour.

---

## Verified limitations

These are the known caveats after automated QA and review passes (evidence: [docs/INTEGRATION.md](docs/INTEGRATION.md), [docs/PERFORMANCE.md](docs/PERFORMANCE.md), [docs/QA_REVIEW.md](docs/QA_REVIEW.md), `test-results/qa-gameplay/QA-GAMEPLAY-REPORT.md`):

- **Character art is stylised and pre-baked.** Terry is assembled from a continuous illustrated face/neck/chest surface (baked into head + torso atlases) and segmented limb meshes (58,592 tris across 15 parts). Back-of-head/shirt views, texture stretching at steep angles and rigid limb-joint overlaps are approximations of the multi-view artwork. Clothing colour swatches in Customize still persist and tint the UI skater poster, but Terry's baked outfit, cap, skin and hands keep their illustrated colours. Operation Kickflip's first-person **weapon viewmodel** is a separate procedural rig (denim sleeves + tactical gloves) and is not Terry's arms. Rig/anatomy research: [docs/CHARACTER_RIGGING_RESEARCH.md](docs/CHARACTER_RIGGING_RESEARCH.md).
- **Bundle size:** the production build is a single **~8.89 MB minified JS bundle (~3.68 MB gzip)** plus **~51 KB gzip CSS**, alongside **~1.4 MB** of external Terry atlas/illustration image files (tiny reverse-strip textures are inlined in the JS). Vite's 2500 kB chunk-size advisory is expected. First cold boot measured ~2–3 s on the test machine. A 60 FPS cap was not confirmed on the integrated test GPU (see above).
- **Hybrid arcade physics, not a rigid-body simulator.** Momentum-preserving grip, automatic slope pumping and arcade air-spin spooling are tuned for THPS-style flow; truck bushings, speed wobble, board flex and rider centre-of-mass timing are simplified. See [docs/NATURAL_MOVEMENT_RESEARCH.md](docs/NATURAL_MOVEMENT_RESEARCH.md) §5.
- **ARC Raiders-style physicality is adapted, not replicated.** There is no ML locomotion runtime; instead the design philosophy is transferred: active-ragdoll bail tumble driven by velocity/bounce/damping, limb flop springs, and 56 simulated street props in a deterministic mini rigid-body solver rendered in 3 instanced draw calls. Props collide with the ground and each other but not with building meshes, and are non-blocking to the skater. Active-ragdoll bails are visual-only layered on the authoritative controller. Details: [docs/ARC_RAIDERS_PHYSICS_RESEARCH.md](docs/ARC_RAIDERS_PHYSICS_RESEARCH.md).
- **Gamepad was verified with a synthetic standard-mapping pad in Playwright, not physical hardware.** Auto-roll, stick carve/spin, 360s, X/Y/B tricks, manual flick/latch and Start pause are covered by `e2e/gamepad-thps.spec.ts`; real-device ergonomics (deadzones, trigger feel) remain untested.
- **No rebinding UI yet.** Keyboard/mouse bindings are rebindable through `InputManager.setBindings()` and persist locally, but the Controls screen is a reference only. Gamepad mapping is fixed to the THPS Xbox layout; nose manual on a pad is the Down→Up stick/D-pad flick (no dedicated button).
- **Audio was verified by unlock/state, event wiring and unit checks, not by a human listening test in this headless environment.** All music and SFX are synthesized procedurally; volume controls and track switching were exercised in-browser.
- **District travel.** The five districts are physically connected by avenues with signposted gates; the **Pause menu** has fast-travel buttons for every district and starting any challenge teleports you to its start. There is no in-world map or HUD minimap; travel by rolling is a 20–35 m ride.
- **Session markers are per-session** (in memory, up to 5); only the most recently placed marker is active and there is no UI shortcut to cycle older pins (a 6th placement recycles the oldest). Settings, progression, deck/wheel/clothing choices, challenge completion, collectibles and records persist in `localStorage` (`griptape:save:v1`, `griptape:settings:v1`, `griptape:bindings:v1`).
- **Replay cameras:** follow mode replays the recorded active camera (first-person or third-person, with the rig hidden appropriately); orbit/free cameras clamp only to a ground height (no collision with buildings).
- **Tutorial onboarding:** the “Find a Rail” step has no world waypoint yet (the nearest rail is a short roll from the flip step), and **H** restarts the tutorial at your current position. **Backspace** or the HUD button skips it (the HUD button needs a free cursor; Backspace works under pointer lock).
- **Park bowl** is a raised flow bowl above the shared y = 0 ground plane with a roll-in chute, rather than a sunken excavation.
- **Desktop-first:** no touch/mobile controls and no localization (English UI).
- **Independent review and QA findings and their fix status** are tracked in [docs/QA_REVIEW.md](docs/QA_REVIEW.md), [docs/INTEGRATION.md](docs/INTEGRATION.md) and `test-results/qa-gameplay/QA-GAMEPLAY-REPORT.md`.

---

## Documentation

| Document | What's inside |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Stack, ownership rules, frame update order, scene graph and flow states |
| [docs/CONTRACTS.md](docs/CONTRACTS.md) | Shared TypeScript contracts, coordinate conventions and module APIs |
| [docs/GAME_DESIGN.md](docs/GAME_DESIGN.md) | Design pillars, game loops, scoring and world design |
| [docs/TUNING.md](docs/TUNING.md) | Feel parameters in `src/config/tuning.ts` and how to tune them |
| [docs/NATURAL_MOVEMENT_RESEARCH.md](docs/NATURAL_MOVEMENT_RESEARCH.md) | Movement physics research, measurements and flow tuning |
| [docs/ARC_RAIDERS_PHYSICS_RESEARCH.md](docs/ARC_RAIDERS_PHYSICS_RESEARCH.md) | Active-ragdoll bails and dynamic street props research |
| [docs/CHARACTER_RIGGING_RESEARCH.md](docs/CHARACTER_RIGGING_RESEARCH.md) | Character anatomy, rigging and procedural skating animation research |
| [src/player/terry/README.md](src/player/terry/README.md) | Terry model: mesh table, baked atlases, runtime loader, regeneration |
| [docs/OPERATION_KICKFLIP.md](docs/OPERATION_KICKFLIP.md) | Expansion design, modes, weapons, missions, bosses, garage & workbench |
| [docs/PERFORMANCE.md](docs/PERFORMANCE.md) | Benchmarks, bottlenecks, optimization log and quality presets |
| [docs/INTEGRATION.md](docs/INTEGRATION.md) | Integration notes, measured end-to-end results |
| [docs/QA_REVIEW.md](docs/QA_REVIEW.md) | Independent QA review, findings and resolutions |
| [docs/TASKS.md](docs/TASKS.md) | Work breakdown and ownership history |

---

## Credits

Designed, built and tuned by **mojomast** (GitHub: [@mojomast](https://github.com/mojomast)). Terry rider model baked from the supplied `Terry-Revised.blend` (unofficial fan tribute, per its author). Built with Three.js, Rapier, Vite, TypeScript, Vitest and Playwright — see [Assets & attribution](#assets--attribution) for licenses and provenance.

If GRIPTAPE made your golden hour a little faster, share a clip of your best line. Skate, land, repeat.
