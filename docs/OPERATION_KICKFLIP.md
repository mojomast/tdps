# GRIPTAPE: OPERATION KICKFLIP — Expansion Design & Integration

**Tagline:** LAND TRICKS. SAVE AMERICA.

A satirical first-person skateboarding action expansion for GRIPTAPE. The original Free Skate experience remains intact; Operation Kickflip layers a campaign, six modes, arcade weapons, a physical 3D workbench, enemies, bosses, a garage headquarters, progression and a style-energy combat loop on top of the existing 120 Hz skate simulation.

---

## 1. Creative direction

- **Premise:** The Null Front — a fictional extremist organisation with a grudge against fun, individuality, skateboarding and loud guitar music — has occupied Marisol Bay and other American cities. America's last hope is a skateboarder with questionable judgment, 36 fictional arcade weapons and no respect for authority.
- **Tone:** late-90s extreme-sports magazine energy × absurd action movie patriotism × comic-book villains × satirical military bureaucracy. Everyone involved understands how ridiculous the premise is; original characters, factions, brands and dialogue only.
- **Look:** existing GRIPTAPE golden-hour zine/paper/ink/coral/marigold/teal identity extended with navy/red/star-gold comic panels, halftone dots, starburst stickers, impact display type, screen-printed textures, comic wipes and proudly excessive patriotic iconography.

---

## 2. Modes

| Mode | What it is |
|---|---|
| **FREE SKATE** | Original GRIPTAPE experience untouched: no enemies, no combat, existing challenges, tutorial, replay, customization, progression. |
| **OPERATION KICKFLIP** | Story campaign: 5 chapters, 15 missions, 5 bosses, mission briefings/radio, district liberation, optional objectives, secrets, mission ratings, unlockable gear. |
| **FREEDOM RUN** | Endless dedicated downhill skyway descent: 32 sloping deck segments + guard walls high above the bay, 32 seeded gates each lap, re-rolled difficulty and escalating score chase on every lap. |
| **LAST BOARD STANDING** | Arena survival waves against escalating Null Front archetypes; between-wave upgrade selection; randomized modifiers. |
| **TRICK OR DIE** | Combat power tied to skate performance: constant movement and trick creativity generate style/power, standing still drains the meter. |
| **SANDBOX** | Customizable encounters, all equipment available, adjustable difficulty/gravity/time scale/invincibility, infinite resources, physics experimentation. |

---

## 3. Controls (Operation modes)

Skating controls are unchanged. In Operation modes the mouse is freed for combat and flip tricks move to **J / K / L**:

| Input | Action |
|---|---|
| W/A/S/D, Shift, Space, C/X, F, Q/E, G, etc. | Existing push/carve/brake/powerslide/ollie/manual/grind/spin/grab controls |
| **J / K / L** | Kickflip / Heelflip / Pop Shove-it (**B** also shove-it) |
| **Left Mouse** | Fire equipped weapon |
| **Right Mouse** | Aim / focus (tighter spread, zoom) |
| **Mouse Wheel** | Cycle owned weapons |
| **R** | Reload |
| **1 – 5** | Activate style abilities: Bullet Time, Freedom Overdrive, Eagle Vision, Gravity Vacation, The American Dream |
| **E** | Interact with garage stations (weapons workbench, mission map, music player, etc.) |
| **H** | Garage hub overlay (Operation modes) |
| **M** | Campaign / mission map |
| **Tab / Esc** | Existing menus / pause |

Free Skate keeps the original mouse mappings (LMB kickflip, RMB heelflip, MMB/B shove-it).

---

## 4. Style Energy & abilities

Style Energy is the shared battery between skateboarding and combat. It builds from ollies, flips, spins, grinds, manuals, gaps, clean landings, trick variety, continuous movement and combat eliminations.

| Ability | Effect |
|---|---|
| **Bullet Time** | Slows simulation around spectacular air tricks / combat while preserving player control feel. |
| **Freedom Overdrive** | Speed, score, music intensity and screen effects spike with comic excess. |
| **Eagle Vision** | Highlights objectives, enemies, collectibles and scoring opportunities. |
| **Gravity Vacation** | Lowers gravity for enormous trick combinations. |
| **The American Dream** | Absurd arcade power window: fireworks, electric guitar, an unnecessarily large bald eagle. |

Combat is not a separate layer: component modules (Kickflip Capacitor, Grind Generator, Manual Transmitter, Airtime Amplifier, Perfect Landing Core, Combo Preserver, Timeline Distorter, Patriot Processor, etc.) bridge tricks into weapon charge, shields, combo protection and time dilation.

---

## 5. Arsenal: 36 weapons × 9 families

Family definitions and full data live in `src/operation/catalog/weapons.ts`; each weapon has a unique procedural 3D model, silhouette, stats, special rule, rarity, unlock condition, 3 upgrade tiers, audio/VFX profiles and humorous description.

| Family | Weapons |
|---|---|
| Sidearms | Liberty Belle · Pocket Patriot · Star Spangler · The Small Amendment |
| Rapid-fire | Freedom Machine · Shredder · Washington's Revenge · Capital Punishment |
| Scatter | Boom Board · Uncle Slam · The Debt Ceiling · Fourth of July |
| Pulse carbines | Eagle One · Constitutional Crisis · Liberty Circuit · Manifest Destiny |
| Precision | Long Weekend · Eagle Eye · Presidential Pardon · State of the Union |
| Heavy | Taxpayer · National Deficit · Big Government · The Filibuster |
| Elemental | Heatwave · Frostbite · Thunder Truck · Chemical Romance |
| Experimental | Gravity Violation · Time Out · Quantum Kickflip · The Federal Reserve |
| Legendary | The Constitution · Bald Eagle 9000 · Freedom Dispenser · The Entire GDP |

---

## 6. Modular attachments (100+ components)

15 categories: holographic displays, energy cores, power cells, elemental converters, arcade FX, trick amplifiers, momentum converters, combo processors, cosmetic housings, animated decals, charms, reactive lighting, presentation effects, sound profiles and color schemes. All data-driven with rarity, compatibility, unlock conditions, cosmetic hooks and gameplay tradeoffs.

---

## 7. Weapons Workbench

`src/operation/workbench/` — a full-screen, interactive 3D garage bench: wooden work surface, pegboard, CRT TV, terminal, flags, posters, decks, cans, trophies and overhead lighting. Drag to rotate, wheel to zoom, hover/click hotspots, live appearance updates, before/after compare, undo/redo, naming, saving, randomizing and restoring defaults across 10 tabs: Arsenal, Customization, Energy modules, Trick modifiers, Appearance, Paint booth, Stickers, Charms, Presets, Collection.

Paint booth: independent primary/secondary/accent/emissive regions, matte/metallic/pearlescent/chrome/carbon/neon finishes, procedural patterns, wear slider, reactive colors, sticker placement, charms/decals. Persistence: `griptape:operation:loadouts:v1`.

---

## 8. The Null Front & bosses

10 modular FSM enemy archetypes (goons, enforcers, robots, drones, shield robots, heavy mechs, rival skaters, jetpack enemies, rollerblade commandos, elite agents) + 5 multi-phase bosses:

1. **The Fun Police Commissioner** — Embarcadero Plaza
2. **The Forklift King** — Dockyard Works
3. **Senator No-Fun** — Marigold Street
4. **Admiral Buzzkill** — Coral Bay Boardwalk
5. **Supreme Director Null** — the floating corporate fortress

Enemies telegraph attacks with arcade warning visuals/audio, have stylised defeat reactions, score/style rewards and scale with difficulty.

---

## 9. Campaign

5 chapters × 3 missions = 15 missions, with briefings, radio conversations, recurring characters, optional objectives, secrets, ratings (S/A/B/C), rewards and unlock chains. Chapter 5 takes place on an absurd floating corporate fortress above Marisol Bay.

---

## 10. Player Headquarters

An explorable, progress-responsive garage near the plaza with 10 stations: Weapons Workbench, Skateboard Customization Bench, Mission Selection Map, Music Player, Television (replays), Mirror (character customization), Practice Area, Arcade Machines, Trophy Shelves, Equipment Display Wall. Skating near a station shows an interaction prompt (`E`). Garage upgrades and trophies visibly evolve the hub.

---

## 11. Progression & economy

Independent Operation progression save (`griptape:operation:v1`) alongside the original save: skate mastery XP/levels/titles, equipment mastery XP per weapon, district reputation, currency, garage upgrades, boss/mission completion, secrets, cosmetic collections, weapon/component unlocks, sandbox settings and loadout presets. No real-money purchases or paid loot boxes; everything earns through play.

---

## 12. Technical architecture

All expansion code lives under `src/operation/` with shared types in `src/contracts/operation.ts` and world anchors in `src/operation/constants.ts`:

- `catalog/` — 36 weapons + 120 components + SVG thumbnails
- `loadout.ts` — pure stat/appearance resolver, validation, randomize, compare, loadout/preset persistence
- `style.ts` — Style Energy, 5 abilities, modifiers, combo announcements
- `combat.ts` — firing modes, projectiles, reload, charge, weapon specials, splash/pierce, enemy port
- `modes.ts` — mode definitions, seeded Freedom Run course gen, LBS waves/upgrades, sandbox rules
- `enemies.ts`, `bosses.ts` — archetypes, FSM AI, procedural models, 5 boss fights
- `campaign.ts`, `progression.ts` — campaign data/runtime and persistent mastery/economy
- `models/weaponModels.ts` — 36 distinct procedural models + live appearance engine
- `vfx.ts` — pooled combat/spectacle effects incl. fireworks & eagle
- `viewmodel.ts` — annotated gloved arms + responsive weapon viewmodel
- `operationAudio.ts` — procedural SFX + dynamic multi-genre music engine
- `workbench/` — flagship interactive 3D workbench
- `ui/` — Operation HUD, mode select, campaign map, briefings, garage menus, results, upgrade picks, comic transitions
- `environment.ts` — garage hub, floating fortress, arena dressing, destructible scenery
- `OperationKickflip.ts` — expansion runtime owned by the orchestrator, integrated into `Game.ts`

Reuse: existing `SkateController`, trick/grind/manual/scoring systems, camera rigs, Three.js renderer/scene, Rapier static physics, dynamic street props, UI/audio architecture. Free Skate remains on the original code paths.

---

## 13. Verification & screenshots

See section 14 below for the final snapshot.

---

## 14. Final verification snapshot

- **Content shipped:** 36 weapons across 9 families (4 per family, all with authored stats, special rules, 3 upgrade tiers, unlock requirements, model silhouettes, audio/VFX profiles and original humorous copy); **120 components across all 15 categories** (8 per category, all 6 rarity tiers, >= 10 legendary/powerful effects, including the 8 named design-example modules); 10 Null Front enemy archetypes; 5 multi-phase bosses; 5 chapters / 15 missions (3 per chapter, all 15 reachable via sequential unlocks); 6 modes; 5 style abilities.
- **Workbench:** standalone full-screen 3D bench (`Workbench.ts`, ~305 KB + `workbench.css` ~108 KB) with its own WebGLRenderer, procedural wood/pegboard/CRT/terminal/flag/trophies/lamp/dust scene, drag-orbit + wheel zoom + inertia, 7 raycast hotspots, split/overlay before-after comparison, undo/redo (cap 40), naming, saving, presets, randomize, restore defaults, 10 functional tabs and paint booth with 4 regions, 6 finishes, 9 patterns, wear slider, reactive glow, stickers, charms and decals. A headless 2D schematic fallback activates if WebGL is unavailable.
- **Persistence keys:** `griptape:operation:v1` (mastery, unlocks, missions, bosses, secrets, garage upgrades, sandbox settings) and `griptape:operation:loadouts:v1` (per-weapon customizations, presets, favorites); existing GRIPTAPE save/settings/bindings keys untouched.
- **Free Skate preservation:** original controls remain unchanged in Free Skate; Operation controls only remap mouse trick buttons to J/K/L while combat modes are active and restore defaults on `deactivate()`. Verified by `e2e/operation-kickflip.spec.ts` test 1 and the original 33-test Playwright suite.
- **Automated tests:** see `docs/INTEGRATION.md` for final unit/E2E counts and build fingerprints.
- **Screenshots:** `test-results/operation/` - `00-title.png`, `01-mode-select.png`, `02-free-skate-preserved.png`, `03-mission-select.png`, `04-mission-briefing.png`, `05-gameplay-first-person.png`, `06-trick-combat.png`, `07-enemy-encounter.png`, `08-mission-result.png`, `09-player-garage.png`, `10-garage-menu.png`, `11-progression-garage.png`, `12-boss-encounter.png`, `13-weapons-workbench.png`, `14-paint-customization.png`, `15-equipment-collection.png`, `16-freedom-run.png`, `17-upgrade-choice.png`.

## 15. Honest limitations / implementation notes

- **Not a literal ARC Raiders/Unreal/ML port.** The project remains a browser deterministic 120 Hz arcade skateboard game; the ARC Raiders pass transferred design philosophy (active-ragdoll bails, emergent street props, momentum) as documented in `docs/ARC_RAIDERS_PHYSICS_RESEARCH.md`. Operation Kickflip adds up to 16 destructible Null Front prop pieces per arena (instanced debris chunks) and 56 pre-existing street props, not a general rigid-body destructible world.
- **Freedom Run** uses the seeded procedural course generator (`generateFreedomCourse`) to place a continuous sequence of glowing gates with varying offsets/kinds ahead of the skater, with escalating difficulty, multipliers, style energy and lap bonuses. It is built as a dedicated descending skyway ring high above Marisol Bay (radius 155 m, 32 sloping deck segments at ~6.7 degrees, 15 m wide ride lane with high visual/collider guard walls on the outside edges, start arch, and 32 colored torus gates seeded from generateFreedomCourse each lap). No city landmarks, water rails or pier obstacles sit in the ride lane. A finish trigger near the bottom teleports to the top with a comic wipe, re-seeding gates and raising difficulty for the next endless lap while keeping score and multipliers.
- **Sandbox tuning** supports difficulty, gravity multiplier, time scale, enemy density, invincible and infinite-resource/all-gear flags in `OperationMastery.sandboxSettings`; the mode select Sandbox Settings panel is informational, and tuning is available through the mastery state (and debug API in tests) rather than a full in-game slider screen.
- **Enemy collision** is constrained to arena circle/floor bounds and avoids spawn-on-player; enemies do not pathfind around world props or separate from each other. Bosses use telegraphed arena attack patterns and 3 phases each.
- **Campaign objective shortcuts:** collect/reach objectives are proximity-based; optional score/spin objectives and secrets work, and test completion verified mission ratings/rewards/unlocks.
- **Performance:** the expansion adds substantial procedural geometry/UI (bundle ~7.00 MB minified / ~2.35 MB gzip; CSS ~299 KB minified / ~50 KB gzip); enemies and destructibles are bounded/capped; Workbench pauses gameplay simulation while open and creates a second WebGL context only while active. Details and caveats in `docs/PERFORMANCE.md`.
- **Presentation sliders:** Camera Shake (additive fire/explosion/hit kick), Viewmodel Movement (sway/bob strength), FOV and Slow-Motion Intensity (scales ability time dilation) are wired live; Speed Blur and Comic Screen FX persist and are passed to the presentation layer, with the strongest visual treatment currently in the CSS HUD/ability effects rather than a full post-processing pipeline.
- **Automated verification** uses headless Chrome with SwiftShader for WebGL and `navigator.webdriver` pointer-lock suppression; no human listening test, physical controller test, or dedicated-GPU FPS validation was possible here.
