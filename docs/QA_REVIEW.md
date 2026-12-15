# GRIPTAPE — Independent Design, Art & Play QA Review

**Reviewer role:** external senior game director / skate-game designer / art director (did not build the game).  
**Build reviewed:** production preview `http://127.0.0.1:4173` (serves `dist/`), source snapshot of 2026-12-14 ~22:00–22:45 local (src unchanged during the session; `dist/` was rebuilt at 22:39 by another process). 1440×900, Chrome (Playwright, headless).  
**Method:** read README, `docs/GAME_DESIGN.md`, `ARCHITECTURE.md`, `TUNING.md`, `INTEGRATION.md`, `PERFORMANCE.md`, plus `Game.ts`, `SkateController.ts`, `GrindSystem.ts`, `FirstPersonCamera.ts`, `PlayerRig.ts`/`RiderBody.ts`, `InputManager.ts`, `bindings.ts`, `ChallengeSystem.ts`, `ChallengeMarkers.ts`, `definitions.ts`, `TutorialSystem.ts`, `AudioSystem.ts`/`SfxEngine.ts`, UI screens. Then played the live game with real keyboard/mouse plus `window.__GRIPTAPE__`/`__GT_DEBUG__`: 60-second first-session playthrough, telemetry probes (push/carve/brake/powerslide/ollie/grind/manual/bail), 5 districts at all main spawns (4 compass directions each) + 25 landmark/POI viewpoints, all 25 challenge starts, full menu/settings/customize/tutorial/replay/pause flows, and an instrumented Web Audio probe.  
**Screenshots:** 121 PNGs in `test-results/review/` (referenced below as `test-results/review/<name>.png`).  
**Limitations:** no audio could be heard (wiring/voice creation verified by instrumentation only); headless FPS (10–22 on a shared machine) is not a fair frame-rate measurement, so performance judgement uses deterministic draw-call/triangle counters and the separate `docs/PERFORMANCE.md`; Playwright synthetic mouse movement does not generate `movementX` under pointer lock, so look was driven through `injectLook`; proportions/colour on screenshots are judged from compressed PNGs.

---

## 1. Executive verdict

**GRIPTAPE is a real, playable game with a distinctive and often genuinely attractive identity — and it is not yet at commercial-indie polish.**

**What works**
- **The zine / golden-hour art direction is the strongest asset.** The title screen (`01-title.png`) is a confident, memorable key art piece: GRIPTAPE wordmark, sticker badge, skater-pass, radio widget, in-engine fountain/mural/clock-tower backdrop. Menus (Customize "Locker Room", Settings "tuning sheet", Controls manual, Credits masthead, 25 challenge "poster" cards) share one coherent editorial system: condensed heavy display, serif accents, mono data, cream paper, ink, coral/marigold, halftone grain. No generic glassmorphism in sight.
- **The world has real places in it.** Embarcadero Plaza's fountain, mural wall, clock tower, kiosk and entry arches; Marigold Street's gateway, theatre facade, "Sidewalk Radio" banner and storefront row; Tidewater's "SEAFOAM MINI 1.4M" branded ramp, big-wave quarter and "TIDEWATER" ground art; Dockyard's "Low Tide" container mural, "Dockyard Works Berthe 07 Est. 1911" facade and giant gantry crane; Coral Bay's arch-to-pier vista with "Sunset Sprint" drop-in, painted plank sun and "The Big Chair". At their best these are postcard shots (`tour-plaza-fountain.png`, `tour-plaza-stairs.png`, `tour-downtown-spawn-N.png`, `tour-downtown-hubba.png`, `tour-industrial-spawn-E.png`, `tour-waterfront-boardwalk.png`, `tour-park-bigwave.png`).
- **Core locomotion basics hit their targets.** Push ramp 3.2 m/s @0.5 s → 6.2 @1.5 s → 10.8 @4 s; carve holds momentum and stops turning when released; brake is progressive; ollie apex 0.36 m (tap) → 0.95 m (full charge, 0.81 s air) exactly as tuned; kickflip/heelflip/shove-it register on real LMB/RMB/MMB and land with clean HUD burst ("BANKED +171", trick feed); 50-50 lock-on, rail traversal, balance meter and bail with separated board + "BAILED! SHAKE IT OFF" sticker all function.
- **Systems integration is solid.** No page errors, console errors, failed requests, NaN or softlocks in any flow I ran. Esc pauses/resumes and re-acquires pointer lock; Tab opens Challenges and Esc returns; V/Esc replay round-trips; settings persist and reset; XP, level-up (LV2 "Curb Apprentice"), deck unlock, deck/wheel/clothing equip propagate to the rig and save; challenge completion unlocks dependants and saves.
- **Audio is real and wired** (instrumented): no AudioContext before first gesture; first click creates a running context; music scheduler, ambience and SFX voices are continuously created; track switching (Wax Poetic → Sidewalk Radio → Saltline) and UI/menu cues work.

**What holds it back from feeling like a commercial indie game**
1. **The first-person body is the weakest art in the game and it is on screen 100% of the time.** The arms are teal tube sleeves ending in flat, mitten-like flesh hands; the hands are the visual signature of the game in every gameplay screenshot. Looking down replaces the hero deck with two giant black "leg tubes". During an ollie or kickflip at riding pitch you cannot see the board or feet at all. The fantasy pillar "board alive under your feet" is not delivered by the rig.
2. **Several systems are wired but feel like first drafts**: powerslide spins and stops instead of drifting; replay Follow mode shows a decapitated rider; challenge start beacons spawn inside the camera and split the screen; the tutorial teaches the manual as a toggle when the engine requires holding C, and has no skip control.
3. **Challenge QA is incomplete.** One featured challenge's start pose is blocked by the terrace 2.3 m ahead ("North Rail Ledger"); another starts facing away from its gap ("Eight-Stair Handoff"); two gap challenges can be cleared with a flat-ground ollie inside overlapping trigger zones; the "long apron rail" named for the 2.5 s Dockyard grind is 10 m and runs out at ~1.9 s from normal push speed.
4. **World surface/detail pass is uneven.** Plaza promenade "asphalt" is covered in huge tan contour-line squiggles; Dockyard asphalt is near-black; connector avenues all use plaza checker tiles (a tile carpet bleeding into every district); downtown backlots/skyline are flat-coloured untextured boxes visible from the parking deck and the 8-stair stage; gate signs are double-sided textures and read mirrored from behind.
5. **No in-game fast travel / district map** despite five connected districts and a ready `fastTravel()` bridge that only the debug API reaches. Players must ride ~90–110 m connector avenues to change district or start challenges from the menu.

**First 30 seconds verdict.** Yes, the opening 30 seconds are *fun enough*: the title sells the fantasy, clicking START FREE SKATE drops you in immediately with no gate, W gets you to ~29 km/h inside 2 s, Space/left-click produce labelled tricks and banked points, and checkpoint beacons are crystal clear. But the opening is not *as fun as it should be*: the spawn view is a huge pale foreground of squiggly "cracks" with the fountain small and off-axis; the hands look wrong; the kickflip is felt only as a HUD card, never seen; a curious player who tries C (manual) or Shift (powerslide) gets a broken-feeling result; and nothing in the first 30 s directly leads you to a rail.

**Would a real skate fan keep playing?** For a session or two, yes — the street/plaza lines, downhill boardwalk, mini ramp, container gap and gantry views have authentic skate-video energy, and the scoring/challenge loop is legible. Retaining them for hours needs: FP board/arms/legs rework, powerslide/grind tuning, challenge-start QA, a fast-travel/map loop, and a material/detail pass. Call it a **promising 6.5/10** today: strong bones and identity, clearly pre-polish.

---

## 2. Top 10 issues (ranked)

> No hard **Blocker** was found: no crash, no softlock, no flow that dead-ends. The first six are release-gating for a commercial indie launch; I would not ship 1.0 with them.

### 1. HIGH — First-person board/flip readability and leg framing are broken as a hero moment
- **Evidence:** `test-results/review/10-kickflip.png` (mid-kickflip at 25 km/h: only arms + "KICKFLIP CATCH ×0.80" card; no board, no feet, no nose in frame), `17-look-straight-down.png` and `19-kickflip-lookdown.png` (looking straight down: two large black tapered leg tubes enter from bottom-left and cover the deck; only toes/edges of the deck visible while flipping), `12-lookdown.png` (at ~-41° pitch the arms point inward like stiff rods and the board is cut by the bottom edge), `20-land-lookdown.png`, `08-ollie.png`.
- **Why it matters:** the game's own pillar #2 is "visible board + feet, satisfying pop"; a kickflip that happens entirely below the frame reduces every flip to a HUD label.
- **Repro:** free skate from spawn → hold W 2 s → hold Space 0.34 s, release, click LMB → screenshot. Then `injectLook(0, 620)` to look straight down.
- **Recommended fix:** `src/camera/FirstPersonCamera.ts` + `src/player/RiderBody.ts` + `src/player/TrickAnimator.ts`:
  - Make the deck readable at riding pitch: lower the eye/pitch bias slightly or place the board ~0.15–0.25 m further forward than the eye line when a trick is active / airborne, so the nose and front foot enter the lower ~15–20% of the default 95° FOV (a small automatic glance-down of 4–7° while `airTime > 0` also helps). At minimum, boost the board's visual size/raise flip arcs so the deck's rotation reads in peripheral view.
  - Rework the FP leg framing (currently the virtual hips are widened ±0.16 m and pushed +0.12 m back in first person — `RiderBody.ts` ~lines 887–910): shorten/thin the "thigh" geometry so it enters from the lower outer corners, add knee bend and a pants material that matches the hoodie's finish, and keep the deck lane clear during flips.
  - Replace the binary arm hide (`RiderBody.setLookDown`: `hide = amount > 0.55`, `applyArmVisibility`) with a ~0.12 s fade/blend; right now both arms pop out and back in a single frame when tilting past ≈ -52° while checking the board.

### 2. HIGH — First-person arms and hands look like placeholders in every frame
- **Evidence:** `02-spawn.png` (two splayed flesh mitts at the bottom edge), `10-kickflip.png` (airborne: arms flung wide, tube sleeves, flat slab hands with no knuckles/grip), `05-carve.png` (one sleeve stabs in at bottom-centre-left), `tour-industrial-biggap.png` (both arms pointing straight forward like a zombie), `12-lookdown.png`.
- **Why it matters:** this is the player's own body, always on screen. It is the single cheapest-looking element in an otherwise carefully art-directed presentation, and it clashes with the detailed deck model and zine UI.
- **Recommended fix:** `src/player/RiderBody.ts`, `src/player/PlayerMaterials.ts`, `src/player/geometry.ts`, `src/animation/limbs.ts`:
  - Give the sleeves a real cuff, cloth folds/crease normal or texture, and a thicker hoodie silhouette instead of uniform tubes with two painted stripes.
  - Rebuild the hand: palm, four articulated fingers in a relaxed curl, thumb, knuckle plane; reuse the skin texture/shading from the head material; avoid palms-up open-hand poses at rest (relax to loose fists/slightly curled hands near the hips like a skater).
  - Reduce their screen presence at rest (lower/closer to corners) and only bring them up on push/balance/grab; tie arm motion to the existing carve/balance/push pose weights. A "Show hands: on/off" option under Settings is an acceptable escape hatch.

### 3. HIGH — Powerslide is a spin-out emergency stop, not a drift
- **Evidence (telemetry, automated):**
  - Straight powerslide at 5.24 m/s: 0.25 s → 4.47 m/s, 0.5 s → 3.74, 1.0 s → 2.97 (slide flag drops at 3.2 m/s min).
  - Powerslide + steer held from 5.21 m/s: 0.14 s → yaw 0.71 rad (41°), 4.51 m/s; 0.29 s → yaw 1.39 rad (80°), 2.92 m/s, **slide already ended**; 0.44 s → 1.30 m/s; 0.59 s → 1.02 m/s. In-game from 7 m/s it ended in 0.7 m/s after a 0.55 s slide (`07-powerslide.png`).
  - So holding Shift+A/D at cruise spins ~150–290°/s and scrubs ~80% of speed in half a second. That contradicts README "powerslide drifts with reduced grip, sharper carve" and the Flow pillar "never fight the controls to keep speed".
- **Repro:** teleport `(0,0,34,yaw 0)`, push 2.2 s, then hold Shift + D or A for 0.3–0.55 s and sample speed/yaw.
- **Recommended fix:** `src/config/tuning.ts` (`MOVEMENT.powerslideCarveFactor 2.0 → ~1.25–1.4`, `powerslideGrip 0.28 → ~0.5–0.6`, `driftGrip 3.0 → ~4.5`, `powerslideMaxSlideAngle 0.95 → ~0.6–0.7`, `powerslideDecel 2.0 → ~1.2–1.5`, lower `powerslideMinSpeed` slightly) and/or `src/movement/SkateController.ts` `simulateGroundMotion` lines 1189–1245 (the lateral velocity cap scrubs speed exponentially when yaw outruns grip). Target: 0.5 s carve at ~7 m/s gives 50–80° direction change and keeps ≥70% speed, with a visible board slide/HUD "POWERSLIDE" cue.

### 4. HIGH — Challenge start beacon spawns inside the camera and cuts the screen in half
- **Evidence:** `ui-challenge-dockyard-started.png` (real UI path: Title → Challenges → DOCKYARD WORKS tab → Start "Dockyard Rail Haul"), `ch-start-industrial-dockyard-rail-haul.png`, `marker-dockyard-rail.png`, `ch-rail-fresh-spawn.png` (same on "North Rail Ledger"). A blinding white/cream pillar occupies the vertical centre of the frame from bottom to top (rendered by the additive beam/gate at the player's own position). After pushing ~0.7 s it disappears (`ui-challenge-dockyard-pushed.png`).
- **Cause:** `ChallengeSystem.getWorldMarkers()` (`src/challenges/ChallengeSystem.ts` ~lines 342–357) always pushes a `kind:'start'` marker at `definition.start.position`; `ChallengeMarkers.update()` (`src/challenges/ChallengeMarkers.ts` ~lines 307–325) renders start markers as a 6.8 m beam + gate + cone. The player is spawned on the same spot, so the camera sits ~0.06 m from the marker axis. Depending on yaw (east-facing grind starts) a crossed billboard plane fills the view.
- **Recommended fix:** do not emit the start marker when the player already starts there (or hide any marker within ~3 m of the camera), or draw the start as a flat ground chevron/decal only. This is a 10-line fix with a huge first-impression payoff.

### 5. HIGH — Replay "Follow" camera shows a decapitated rider blocking the view
- **Evidence:** `ui-replay-follow.png` (press V after riding): the recorded first-person camera renders the rider with the head hidden (`rigSetFirstPerson(true)`) — floating teal shoulder stumps, no head/neck, and black hip/leg blobs dead centre above the replay deck. Orbit (`ui-replay-orbit.png`) and free (`ui-replay-free.png`) show the charming full chibi rider and are excellent.
- **Cause:** `Game.frameReplay()` (`src/Game.ts` ~lines 599–620) sets `rigSetFirstPerson(this.replay.getCameraMode() === 'follow')` and keeps the rig visible; `RiderBody.applyHeadVisibility()` hides only the head/torso shell.
- **Recommended fix:** in Follow mode hide the whole rig (`rig.setVisible(false)`) for a clean recorded POV, *or* better, make replay "Follow" a third-person chase camera with `setFirstPerson(false)`. Never render the hide-head-only state.

### 6. HIGH — Several challenge start poses are physically broken (stall / backwards / rolling)
- **North Rail Ledger (Plaza)** — `ch-rail-fresh-spawn.png`, `grind-spawn-north-rail.png`. Start `(12.5, 0, -30.1)` facing east (`definitions.ts` line 141, `start('plaza', 12.5, -30, -HALF_PI)`) sits 2.3 m before the 19 m rail's start post/raised terrace edge. Holding W 0.9 s → x = 14.74, speed 1.05 m/s; 1.2 s → x = 14.79, speed 0.09 m/s. You cannot build speed, and ollie+F (minimum entry speed 2.3 m/s) cannot lock. The "obvious" first attempt from the challenge spawn fails.
- **Eight-Stair Handoff (Downtown, locked behind Marigold Rush)** — `ch-play-8stair-startpose.png` vs `ch-play-8stair-turned.png`. `startAt('downtown', 15, 1.5, -17.2, 0, …)` with `yaw 0` faces north toward the theatre/backlot edge; the gap runs south (`from` local z = −11.6 → `to` local z = −5.4, i.e. +Z). The player starts facing 180° away, on a featureless dark slab with a black world-edge band visible to the right. Set `yaw = Math.PI` and check the stage-top view/edge treatment.
- **Forklift Footprint (Industrial)** — `ch-start-industrial-forklift-footprint.png`. Start `(108, 0, 30)` has the player already rolling at 1.36 m/s (5 km/h) with no input after 1 s, on a slope/edge beside the container canyon; the description says "painted loading square outside the yard office", but the precision ring is the bare 2.8 m cyan ring between the Low Tide/77 containers (`zone.center` local (0, 8) = world (108, 22)). Fix spawn to flat ground in front of the marker and align copy/zone, or re-theme the marker as a painted "loading square".
- **Recommended fix:** `src/challenges/definitions.ts` (start poses/yaws); add an automated "challenge start sanity" test that holds W for 1.5 s from every `definition.start` and asserts ≥5.5 m/s and displacement ≥5 m with no collision, plus a "first target visible in forward 60° cone" check.

### 7. HIGH — Onboarding teaches the wrong manual input and has no skip
- **Evidence/code:** `TutorialSystem.ts` step 7 (`manual`, lines 61–67) says *"press C to lift the nose … press C again to drop"*; README says "C / X Manual / Nose manual"; GAME_DESIGN says "C / X Manual" — but `SkateController.tryEnterManual()` consumes only the key-down edge and `stepManual()` (lines 2155–2208) **ends the manual after 0.12 s (`MANUAL.exitGrace`) unless C is held**. ControlsScreen correctly says "Hold on the ground … Release to drop." Browser test: a real C tap (down+up) → manual ends before/at 120 ms (step requires 0.35 s), so following the tutorial text cannot complete the step; holding C works (`hud-manual-virtual.png` shows the HUD meter with a held manual).
- **No skip:** `TutorialSystem.skipStep()` (line 303) is never called from any UI or binding; the tutorial HUD panel has no Skip button (verified in DOM and `ui-tutorial-step1.png`); the only exits are pausing → Return to title, starting a challenge, or finishing. README/INTEGRATION claim it is "always skippable".
- **Grind step:** step 6 asks the player to "Ollie toward a low rail and press F" with no beacon/target; with the start pose right in front of the decorative terrace stairs and the nearest grindable 7 m Start Line ledge, a new skater has little chance of discovering the ollie→F timing unaided. It also does not mention that F must be pressed in the air.
- **Recommended fix:** `src/tutorial/TutorialSystem.ts`: rewrite manual step ("Hold C to lift the nose and balance with A/D; release to drop") or implement true toggle semantics as documented; add a visible "SKIP TUTORIAL" / "NEXT" control in the HUD tutorial panel (wire `skipStep` or stop the tutorial) and bind a key; for the grind step, spawn a temporary low practice rail/ledge in front of the plaza spawn or point a beacon at the Start Line ledge, and say "pop, then press F near the rail".

### 8. MEDIUM — Challenge integrity: gapped targets are bypassable, and the 2.5 s Dockyard grind fails on the rail it recommends
- **Gap overlap, verified in-game:**
  - *Planter Pop*: `gap.from (12, 0.9, -10)`, `gap.to (12, 0, -5)`, `radius 3.5` → zones overlap over z ∈ [−8.5, −6.5]. Teleported to `(12, 0, -6.6)` (flat ground at the foot of the stairs, never touching them), held Space 0.4 s, released → landed at z = −6.72, **challenge completed**, XP 150 → 430.
  - *Pier Pressure Drop*: `from (0, 0.95, 129.8)`, `to (0, 0.02, 134)`, `radius 2.6` → 1.0 m overlap. Teleported to `(0, 0.02, 131.9)`, flat ollie → **challenge completed** with no funbox launch.
  - Cause: `ChallengeSystem.armGap()` arms whenever within `gap.radius` of `from`, regardless of surface/air; `onGapLanding()` only checks landing within `gap.radius` of `to` plus `minAirTime`.
- **Dockyard Rail Haul:** target 2.5 s; copy names "the loading-dock edges and the long apron rail"; `industrial:rail:apron:low` is 10 m (`[103.5,3]→[113.5,3]`, y = 0.42). Grind friction on steel is 1.0 m/s². A clean, balanced 50-50 entered at x = 104.92 at 5.43 m/s (normal push speed) reached the rail end at 113.53 after **1.93 s** — challenge progress 1.93/2.5, fail. Faster entry makes it worse (less time on a fixed rail); you need entry ≤ ~5.2 m/s from the very start, or one of the 14 m dock edges.
- **Minor:** *Street Corner Stories* zones 2 ("Bus Shelter") and 3 ("Eight-Stair Hub") are 3.0 m apart with radii 4.5/5.0, so both complete at once.
- **Recommended fix:** `definitions.ts` + `ChallengeSystem.onGapLanding`: require `from` and `to` discs to be disjoint with margin (`2r < |to−from| − 0.5`), and require take-off from the `from` surface/air (e.g., armed only while grounded inside `from` then airborne for ≥ minAir with landing outside `from`). For Dockyard set target 1.8 s or lengthen the apron rail/cut steel grind friction to ~0.75; prefer 14 m loading-dock edges in copy. Separate Street Stories zones.

### 9. MEDIUM — No player-facing fast travel/district select; connectors and gate signs look unfinished
- **Evidence:** `fastTravel(districtId)` exists in `Game.ts` (lines 996–1022) and the UI bridge (line 1305) but nothing in `src/ui/` calls it (grep). Pause (`ui-pause.png`) has Resume/Restart/Challenges/Customize/Settings/Controls/Title — no map or travel. Title has no district buttons. Districts are ~82–110 m apart via connector avenues, so 8 challenges in other districts require a long ride (or cancelling and restarting from Challenges).
- **Mirrored sign:** `tour-downtown-spawn-S.png` (from the downtown main spawn, look behind): the gateway sign is a `THREE.DoubleSide` plane (`src/world/districts/downtown.ts` lines 3725–3745) so from the south it reads **"TEERTS DLOGIRAM"** mirrored, with "YAB LOSIRAM" under it.
- **Tile bleed:** every connector uses the Embarcadero plaza checker-tile carpet (`tour-industrial-spawn-W.png`, `tour-downtown-spawn-S.png`, `tour-park-spawn-E.png`) and switches abruptly to each district's asphalt at the gate.
- **World edge:** `ch-play-8stair-startpose.png` shows an empty dark horizon band right of the theatre.
- **Recommended fix:** (a) add a "TRAVEL" section to `PauseScreen` (and/or title Skater Pass card) calling `bridge.fastTravel` with the 5 district cards already in `UiMenuData.districts`; (b) render text signs as two back-to-back planes with a dedicated back design (or non-text back) instead of `DoubleSide`; (c) give each connector its destination district's surface/kerb palette or a neutral asphalt with a painted lane, and cap connector ends with facades/trees.

### 10. MEDIUM — Surface materials and skyline placeholder boxes undercut the art direction in key views
- **Plaza "asphalt":** `02-spawn.png`, `04-cruise.png`, `10-kickflip.png`, `19-kickflip-lookdown.png` — the promenade carpet is dominated by large freehand "contour line" squiggles (from `drawAsphalt(..., cracked=true)` in `src/rendering/Materials.ts` ~lines 682–700 / 2859) that read as a topo map or hair, not cracked asphalt; up close (`17-look-straight-down.png`, `19-kickflip-lookdown.png`) it is the ground seen during every look-down trick.
- **Dockyard asphalt:** `tour-industrial-spawn-N.png`, `tour-industrial-spawn-E.png`, `tour-industrial-gantry.png`, `tour-industrial-mural.png` — asphalt renders near-black with mirror-like wavy highlights, so the lower 45% of several hero shots is a black pit and the yellow lines float. Raise albedo/roughness or relight.
- **Flat-colour skyline boxes:** `tour-downtown-parking.png` (ugly stretched "hammered leather" underside ceiling + white glare blob on floor), `tour-downtown-parkingdeck.png` (huge blank cream wall plus a stray glowing cyan bar on the deck), `tour-downtown-alley.png` (camera can clip a palm trunk; blank concrete wall side), `ch-start-downtown-bus-stop-long-grind.png` and `ch-play-8stair-turned.png` (teal and cream 3-storey slabs with zero windows), `tour-downtown-spawn-N.png` (Sage-green featureless block right foreground). `downtown.ts` "Edge backlot buildings" (~lines 3756–3776) are plain `kit.box` with a material only.
- **Waterfront pierscape:** `ch-start-waterfront-pier-pressure-drop.png` and `tour-waterfront-pier.png` are golden-on-gold with limited hue separation (wood, sky, funbox and beacons all in the same cream/amber value band); two gap beacons + badges "1" and "2" overlap in the centre.
- **Recommended fix:** tone down/remove the cracked-asphalt crack branches or use them only on borders; lift Dockyard asphalt albedo/roughness (`Materials.ts` material defs/asphalt palettes); give backlot boxes window-band/roof-detail materials or textured facades, texture/soften the parking underside ceiling and remove the glowing bar; rotate the alley spawn/palm placement so the trunk cannot intersect the camera; add a teal sea/cool shadow band and contrasting funbox colour at the pier.

---

## 3. Additional issues worth fixing (not in top 10)

| Sev | Issue | Evidence / repro | Fix location |
|---|---|---|---|
| Med | **No checkpoint feedback/juice**: passing a race/line/explore checkpoint only bumps the HUD counter/marker; no audio, no toast/flash. `challenge:progress` is emitted but nobody subscribes. | Code: `ChallengeSystem.maybeEmitProgress` (line 838–847); AudioSystem subscribes only to `challenge:completed/started`. | `Game.registerEventHandlers`: subscribe `challenge:progress` → `audio.playCue('checkpoint')` + toast/burst. |
| Med | **`checkpoint` and `bump` cues are dead code.** `SfxEngine` implements them and `AudioSystem.MANUAL_ONLY_CUES` lists them, but grep finds no `playCue('checkpoint')` / `playCue('bump')` anywhere. Wall hits are silent; checkpoint hits are silent. | `src/audio/SfxEngine.ts` lines 546/555; `AudioSystem.ts` lines 79–88. | Call them from Game / ChallengeSystem events. |
| Low | Trick card reads **"CATCH ×0.00"** mid-flip and fades to near-invisible over bright ground. | `19-kickflip-lookdown.png`; `10-kickflip.png` shows ×0.80. | `Hud.ts` updateTrickPop: show charge/progress or hide quality until catch; keep dark card opacity ≥ 0.9 while visible. |
| Low | Challenge **start marker** also collides with first checkpoint rings that sit at the same spot (badges 1 & 2 stacked at pier). | `ch-start-waterfront-pier-pressure-drop.png`. | Offset takeoff/landing markers or only show the active gap endpoint. |
| Low | **Toasts** stack up to 3 high, linger over Pause/Settings screens, and survive screen changes. | `ui-settings-ingame.png` (toast over settings), `ch-start-*` screenshots with 2–3 toasts. | Clear/compact toasts on `showScreen`; cap 1 visible; move below top bar. |
| Low | **Waterfront spawn** puts the camera directly under the "CORAL BAY" arch banner, cropping it at the top of the frame. | `tour-waterfront-spawn-S.png`, `tour-waterfront-spawn-E.png`. | Move main spawn z 74 → ~71 or raise the arch/banner ~0.8 m. |
| Low | **Plaza spawn composition**: huge empty foreground, fountain small and left-of-axis, N-medallion/terrace dead centre; squiggle carpet. | `02-spawn.png` vs the much stronger `tour-plaza-fountain.png`. | Move main spawn to `(0, 24)` with yaw ≈ +0.25 (toward fountain/mural); reduce crack pattern. |
| Low | **Customize**: deck description is truncated twice (ellipsis + vertical clip `sh 48 / ch 32`); wheels/clothing sit below the fold with no scroll cue. | `ui-customize-title.png`; DOM check flagged `.cz-poster__desc`, `.cz-deck__desc`. | `CustomizeScreen.ts` + `.cz-*` CSS: allow 2 lines/auto height; add section anchors or scroll hint. |
| Low | **Draw calls above budget in several directions**: Plaza N 1181, Park E 1673, Industrial W 1600, Downtown S 1512 / Mid 1661 / Theatre 1796, Waterfront N 1634 (triangles only 70–160k). FPS in headless iGPU 10–22. | State logs from tour runs; see also `docs/PERFORMANCE.md` (Plaza 1181, shadows add ~440 calls, 13 point lights, 920 shadow casters). | Rendering/world: cut shadow casters & per-prop meshes, merge/instance trim, reduce point lights (or bake district lights), audit quality presets. |
| Low | **Spawn teleport near alley** `(-23, 0, -97)` drops/falls into an air state beside a palm trunk crossing the camera; alley basketball-hoop spot is cluttered. Checkpoint `(-23, -101.8)` itself is fine. | `tour-downtown-alley.png`; `s13-spawns` shows official alley spawn grounded. | Move alley checkpoint to the cleaner open lane; widen alley path near the tree. |
| Low | After `cancelChallenge`, `getState().mode` remains `'challenge'` (only metadata) and leftover start-marker/beacons can persist ~1 frame. | `s11-flow` telemetry. | `Game.cancelChallenge` set `mode = tutorial.isActive() ? 'tutorial' : 'free'`. |
| Low | **First 22 s hint bar** is a single 11-px line of 8 clauses (`0.64em`, `white-space: nowrap`) that briefly overlaps the speed panel at UI scale 1.3; no mention that F must be pressed in the air or that C is hold. | `02-spawn.png`, `ui-hud-scale-1.3.png`; `styles.css` `.hud-hint` line 6119. | Shorten to 3–4 core inputs, bump size, mention "pop then F". |
| Low | `F3` physics wireframes are active in the production build. | `Game.onWindowKeyDown` line 444. | Gate behind dev flag if not wanted in 1.0. |
| Low | **Replay UI**: follow-mode recorded camera is the FP POV without the board (see #5); timeline/overlay itself is strong. Free-cam starts far from the rider in wide orbit. | `ui-replay-follow.png`, `ui-replay-orbit.png`, `ui-replay-free.png`. | Fix follow mode; initialise free/orbit cameras at a closer radius. |
| Low | **Park bowl reads as a raised orange planter**, not a deep bowl; park middle is pale/flat from eye level. | `tour-park-bowl.png`, `tour-park-street.png`. | Strengthen coping/teal interior contrast & add a roll-in sign/threshold to signal "bowl". |
| Low | **Gantry crane** is chunky flat-yellow beams/striped plinths ("megazord table"); underside view is crude. | `tour-industrial-gantry.png`, `tour-industrial-spawn-E.png`. | Bevel/darken structure, add lattice/cable/hook detail, reduce hazard stripes on columns. |
| Low | **Marigold gate view (back)** has flat red box buildings and a barren tile connector. | `tour-downtown-spawn-S.png`. | See #9 / #10. |

---

## 4. District-by-district visual & level review

Spawn views were captured facing N (`yaw 0`, −Z), E (`yaw −π/2`), S (`π`), W (`+π/2`) at 1440×900; fast-travel yaws are Plaza 0, Park +π/2 (west into park), Industrial −π/2 (east), Downtown 0 (north up Marigold), Waterfront π (south toward pier).

### Embarcadero Plaza — the flagship, strongest postcard set, weakest default framing
- **Spawn-eye composition (`02-spawn.png`, `tour-plaza-spawn-N.png`):** ground-level grid of pale "asphalt" with heavy tan squiggle lines and double gold lane lines leads to a small raised terrace with white steps, an "N" compass medallion, the fountain far-left-of-centre and small, "MARISOL BAY" mural at centre, clock tower, brick shop rows, one huge palm trunk at right. It reads as a real, sun-baked civic plaza but the first frame is 45% flat squiggle carpet and the fountain (the postcard hero of the title screen) is peripheral. Turning around (`tour-plaza-spawn-S.png`) is actually the best view: the GRIPTAPE "SEE YOU AT THE FOUNTAIN" arch frames the Coral Bay arch axis — great.
- **Landmarks:** fountain (`tour-plaza-fountain.png` — tiered golden "sunburst" fountain with pennant lights, patterned tile ring, mural + clock tower + storefronts behind: excellent), Grand Terrace 5-stair with twin rails beside the mural (`tour-plaza-stairs.png` — clear obstacle read, good colours), "Curb Appeal Skates" / "Saltline Supply" / "Marisol Bay Cigar Co." storefronts (`tour-plaza-spawn-E.png`), "Poe & Co. Coffee" kiosk with umbrellas/tables/string lights (`tour-plaza-kiosk.png` — warm, lived-in), the long "MARISOL BAY" mural wall (`tour-plaza-mural.png`, slightly soft texture but charming).
- **Flow/readability:** strong open plaza with many marble ledges, planter rims, manual pads, banks, 5-stair and the 19 m north-terrace rail. Grinds are mostly low-contrast: steel rails read as thin dark lines, marble ledges blend with the pale ground at speed; more top-surface colour/coping highlights or run-up decals would help. The terraces/planters around the north/edges create small pocket spaces behind the shops (rail area) that feel disconnected rather than looped.
- **Dead ends / traps:** the straight spawn line (hold W from z=30 north) ends at the north terrace wall (~z = −19.6) in 6 s; fine, but the North Rail Ledger start is broken there (issue #6).
- **Density:** busy in the right way on the south/east sides; the north terrace behind the mural feels sparse and warehouse-like.
- **Overall:** 8/10 environment, 6/10 first-frame composition.

### Tidewater Skatepark — best spawn vista, flat mid-ground, weak bowl read
- **Spawn-eye (`tour-park-spawn-W.png`, fast-travel view):** excellent: giant "TIDEWATER" ground typography, pastel concrete, ramps, palms, sun in sky, low draw calls (508). Looking back (`tour-park-spawn-E.png`) the "TIDEWATER SKATEPARK" entry arch + plaza tiles + low-rise blocks read cleanly (1673 calls, the heaviest park view).
- **Landmarks:** Seafoam Mini Ramp (`tour-park-miniramp.png` — orange side panel with "SEAFOAM MINI 1.4M / DROP IN / FUND THE TIDE", teal riding surface, safety rail: standout), Big Wave quarter (`tour-park-bigwave.png` — bold teal/orange wave face, strong silhouette), street-course text "RIDE · CREATE · REPEAT" with funbox/pyramid (`tour-park-street.png`), Lifeguard Roll-In (`tour-park-rollin.png`, "ROLL IN" text is oriented for riders at the top/descending; from the bottom it reads upside-down).
- **Weak spots:** the "Flow Bowl" (`tour-park-bowl.png`) reads as a raised orange circular planter/dais with a teal rim rather than a bowl — it doesn't invite you in. Ground is uniformly pale grey concrete, so small obstacles (flat bars, manual pads) disappear against it at 10–15 m; eye-level shots are ~50% empty concrete + sky. Park is the least buggy, cleanest district.
- **Overall:** 7.5/10; the safest and most consistent district.

### Dockyard Works — best "line" vistas, worst ground value and some crude hero geometry
- **Spawn-eye:** fast-travel yaw faces east: `tour-industrial-spawn-E.png` is one of the best shots in the game — double yellow line, dark yard, Low Tide container mural right, Saltline/warehouse row left, hazard-striped ramps, gantry crane on the axis. `tour-industrial-spawn-N.png` (gate area) has a big yellow/black hoarding pillar at the left and low framed "Dockyard Works Berth 07 Est. 1911" facade. Looking back west (`tour-industrial-spawn-W.png`) shows the gate, the plaza-tile carpet, a flat orange box building and the clock tower.
- **Landmarks:** Warehouse Row loading docks (`tour-industrial-warehouse.png` — strong industrial facade with shutters, forklifts, containers), container canyon / roll-in (`tour-industrial-containers.png` — diamond-plate roll-in, Low Tide & 77 containers, crane behind, strong flow), "KEEP THE BAY WEIRD" Low Tide mural (`tour-industrial-mural.png` — great flavour, texture a little soft), giant gantry crane (`tour-industrial-gantry.png` — impressive silhouette from afar, chunky flat-yellow toy-like beams from below; floating hook/load in the sky reads odd), the container-top gap with a painted "4.3" on the ground (`ch-start-industrial-forklift-footprint.png` — nice touch).
- **Weak spots:** asphalt is nearly black and glossy in every direction; the huge beige ramp/wedge near the big-gap start (`tour-industrial-biggap.png`) fills the frame with flat texture and zombie arms; 1600–1673 draw calls looking back toward the connectors; backlot edges flat.
- **Flow/readability:** strong lines (dock ledge 14 m, dock b 13.6 m, pipe avenue 12 m, apron rail 10 m, container canyon 4.3 m). Dark ground + dark steel = grindables are harder to read than in other districts; the hazard-striped containers and yellow markings do most of the readability work.
- **Overall:** 7.5/10 environment with standout industrial identity; fix asphalt value and crane geometry to reach 9.

### Marigold Street — best cinematic street corridor and spawn framing; roughest backstage
- **Spawn-eye (`tour-downtown-spawn-N.png`, fast travel):** strongest main-spawn composition. Overhead "MARIGOLD STREET — SHOP · SKATE · EAT LOCAL" gateway, brick storefront canyon, hanging lights, crosswalk, "POE", "Sidewalk Radio 101.3 FM" neon, theatre framed at the vanishing point. `tour-downtown-mid.png` with the "SIDEWALK RADIO 101.3 FM" banner across the street and the Palace marquee ahead is postcard-grade. `tour-downtown-hubba.png` ("TURN IT UP" storefront, 8-stair + rails, bus shelter, theatre) is the district's best frame.
- **Landmarks:** Palace Theatre (`tour-downtown-theatre.png` — marquee, bulbs, doors, posters, vertical PALACE sign; facade art-deco "squiggle" linework looks hand-doodled and marquee text is tiny from 12 m), "Sidewalk Radio" storefront & mural, bus shelter, 8-stair hubba, the gateway.
- **Weak spots:** everything off the main corridor: the parking garage underside (`tour-downtown-parking.png` — low hammered-leather ceiling texture, glaring white floor blob, tiny signs), parking deck top (`tour-downtown-parkingdeck.png` — big blank cream wall with only the radio sign, a stray glowing cyan bar on the deck, flat teal/cream boxes on the horizon), alley (`tour-downtown-alley.png` — camera inside a palm trunk, big blank wall), rear/side boxes (`ch-start-downtown-bus-stop-long-grind.png`, `ch-play-8stair-turned.png`) are untextured primitives; the back of the gateway sign is mirrored (`tour-downtown-spawn-S.png`).
- **Flow/readability:** the main street is a clean 60 m downhill run with crosswalks, ledges, 8-stair + rails, bus-rail, curbs; strong. The eight-stair handoff challenge starts backwards.
- **Overall:** 8.5/10 for the hero corridor, 4/10 for the parking/backlot areas; average 7/10.

### Coral Bay Boardwalk — best arrival vista and strongest "golden hour" mood; over-warm pier and thin arcade
- **Spawn-eye (`tour-waterfront-spawn-S.png`, fast travel):** inviting and clear: CORAL BAY arch framing the boardwalk with a big painted white arrow, string lights receding to the "CORAL BAY PIER" arch, surf shop row, arcade neon, "The Big Chair" left, hot-air balloon in the sky. Issue: the arch banner is cut off by the top of the frame (spawn too close / arch too low). `tour-waterfront-boardwalk.png` and `tour-waterfront-pier.png` continue the vista well; `tour-waterfront-spawn-E/W` hit blank cream/teal boxes.
- **Landmarks:** boardwalk promenade + sea, Coral Bay Pier with kiosk, "SUNSET POINT" sign, lifeguard towers/cabanas, dunes and sails on the horizon; "SUNSET SPRINT — DROP IN · 24M · 18+ M/S" downhill ramp header (`tour-waterfront-downhill.png` — exciting, though the banner is clipped by the HUD at top-right); beach with giant Adirondack chair and "Coral Bay Kites" hut (`tour-waterfront-beach.png` — kitsch charm; a dark diagonal plank/shadow cuts the foreground); arcade frontage (`tour-waterfront-arcade.png` — neon "CORAL BAY ARCADE" sign is nice but the building is a black box with three floating pink/teal/yellow cubes and a "YOUR HAIR" flat facade).
- **Weak spots:** pier is over-warm golden-on-gold; gap markers/badges overlap and blow out the centre (`ch-start-waterfront-pier-pressure-drop.png`); wide empty boardwalk lane (good for the sprint, sparse on foot); ~1634 draw calls looking north back through the gate.
- **Flow/readability:** best long-line district: downhill rails (24 m each side), 25.9 m seawall ledge, 21.4 m pier rails, long boardwalk lanes, clear destinations (downhill → pier → sunset point). Beach ramp/lifeguard tower are easy to spot.
- **Overall:** 8/10 mood and flow; needs colour separation on the pier and an arcade/beach detail pass.

---

## 5. First-person feel & rig review

**Measured behaviour**
- **Push/coast:** 0.5 s → 3.20 m/s; 1.0 s → 4.76; 1.5 s → 6.16; 2.0 s → 7.41; 3.0 s → 9.49; 4.0 s → 10.77 m/s (38.8 km/h); coasting bleeds ~2 m/s in the first second. Meets "cruise 6–9, fast 10–14" targets. Acceleration feels good (immediate first push, visible speed ramp).
- **Carve:** at ~6.1–6.9 m/s, 0.3 s steer = 0.70 rad (40°), 0.6 s = 1.41 rad (81°), 0.9 s = 2.11 rad (121°); yaw freezes immediately when steer is released. Very responsive, arguably twitchy ("on rails") at 25 km/h but forgiving for line correction; high-speed factor (`carveHighSpeedFactor 0.48` above 7→16 m/s) should temper it at speed (not separately probed).
- **Brake:** 8.99 → 5.23 in 0.5 s → 1.83 in 1.0 s → 0 in 1.5 s. Smooth, predictable.
- **Powerslide:** broken as a drift — see Top issue #3. Straight slide bleeds 1.5 m/s per second and drops out of slide state at 3.2 m/s; steering multiplies yaw to ~5 rad/s and kills speed. In practice Shift is only useful as a quick-stop; `07-powerslide.png` shows the result (2 km/h, facing a shop).
- **Ollie:** hold 0.06 s → apex 0.36 m / 0.49 s air; 0.2 s → 0.48 m / 0.57 s; 0.4 s → 0.68 m / 0.69 s; 0.62 s → 0.95 m / 0.81 s. Clean, matches tuning; charge is readable on the hands/body and HUD ring. Real Space bar worked.
- **Camera:** 95° base FOV (setting 72–112), speed FOV boost is subtle: +0.2° at 6.6 m/s, ≈ +3.5° at 10.8 m/s with default motion intensity 0.8 (`fovSpeedStart 5`, `fovSpeedEnd 19`, `fovSpeedBoost 11`). Speed sells mostly through geometry and arms, not FOV. Roll is capped at 4.3° (`MAX_ROLL_BASE 0.075` rad × motion); measured -0.045 rad in a 25 km/h carve — subtle, tasteful. Horizon stays upright through tricks (camera ignores board rotation) — good. Head bob 1.8 cm, landing dip up to 13 cm; camera sweep from 1.15 m anchor prevents walls from swallowing the eye.
- **Look-down & board:** `injectLook(0, 300)` → pitch −0.71 rad: arms stretch inward as stiff sleeves, deck barely peeks in at the very bottom (`12-lookdown.png`). At full −1.36 rad (`17-look-straight-down.png`) arms hide (abruptly — binary `setLookDown` threshold 0.55) and the view is dominated by two oversized black leg tubes; shoe toes and deck edges are visible but the deck is mostly covered, and mid-kickflip (`19-kickflip-lookdown.png`) the board all but disappears. At normal pitch there is zero board/foot presence; flips are audio+HUD only (`10-kickflip.png`).
- **Landing/bail feedback:** clean landings compress/dip subtly, burst HUD ("+171 BANKED") and trick feed work well (`11-kickflip-landed.png`). Forced rotation bail (yaw 2.47 rad on touchdown): mode `bail` immediately, board separates and tumbles ahead (visible in `bail-frame2.png`), big coral "BAILED! SHAKE IT OFF — RESET TO LAST SAFE SPOT" sticker at bottom centre, speed card switches to "BAIL", auto-recovery in ~1.2 s. The camera itself barely registers a bail (no tumble or dip), so the crash feels softer than the sticker suggests; the arms disappear entirely (fine) and the tumble reads mostly through the board sliding away.
- **Grind/manual feel:** grind lock-on works with buffered F in air; balance is an inverted pendulum; steering **A (steer −1)** corrects positive balance (telemetry: correct-sign auto-balance held within ±0.07 for 1.9 s; wrong sign bailed at 1.1 s). During a manual the bottom-centre card becomes the combo/balance panel ("COMBO · LAND IT — 17 ×1.5 — MANUAL +11" with a thin balance gauge along its top edge, `hud-manual-virtual.png`). Manual requires holding C (see Top #7); release grace 0.12 s. Speed card shows mode (GROUND / AIR / GRIND / MANUAL / BAIL), surface and stance — good.

**Verdict:** locomotion/ollie/brake feel good; camera stable and safe; **the body rig and powerslide are what stop the FP fantasy from landing.**

---

## 6. HUD / UI / UX review (1440×900)

**Strengths**
- **HUD center is clear in free skate.** Persistent elements live in the corners: brand + Run Score/Best Combo (top-left), district + level tag + collectible chip (top-right), session markers (bottom-left), speed card (bottom-right), 6-item trick feed above markers, bottom-centre hint bar for the first 22 s, transient center-top toast, bottom-centre trick card/burst. Challenge tracker slots under the district card; balance/charge appear near bottom centre only in context.
- **Typography/identity** is consistent and evocative across title, pause, settings, controls, credits, challenges, customize, replay overlay and tutorial ("SKATE SCHOOL · STEP 1/9"). No text overflow at 1.0 UI scale; at 1.3 scale (`ui-hud-scale-1.3.png`, `ui-challenges-scale-1.3.png`) the HUD still fits and the hint bar merely kisses the speed card.
- **Challenges screen (`ui-challenges-title.png`, `ui-challenges-dockyard-filter.png`)** is excellent: poster grid (Goal/Clock/XP), "NOT SKATED YET" stamps, LOCKED overlays with prerequisite copy, district filter tabs with counts, summary ("0/25 CLEARED · 8 LOCKED"), active challenge banner + cancel. Clear and handsome; long scroll for 25 cards but filters help.
- **Customize (`ui-customize-title.png`, `ui-customize-ingame.png`):** "The Locker Room" poster ("LOOKIN' FRESH"), deck cards with lock reasons ("REACH LEVEL 2"), wheels, clothing swatches, achievements. Equip flow verified live (unlocked "Sunset Bleach" deck after LV2 and a shirt swatch): rig colours updated and saved to `griptape:save:v1`. Minor: description truncation; wheels/clothes below fold without scroll hint.
- **Settings (`ui-settings-title.png`, `ui-settings-ingame.png`):** dense but clean "tuning sheet" (sensitivity, invert Y, FOV 72–112, motion, camera roll, head bob, mute/volumes, units, speedometer, hints, FPS, quality low/medium/high/ultra, UI scale 0.8–1.3, reset). Live apply + persistence + reset verified.
- **Controls (`ui-controls-title.png`)** is a genuinely useful manual page: every binding, grid/air details, grind modifiers, manual, markers, replay, gamepad, combos, tips; scrolls cleanly below the fold. It is the source of truth that contradicts the tutorial on C (hold vs tap).
- **Credits (`ui-credits-title.png`)**: masthead-style editorial, tracks list, tooling/attribution statement; scrolls below fold; classy.
- **Pause (`ui-pause.png`)**: strong editorial "PAUSED" sheet with run stats and 7 actions; Esc toggles pause/resume with pointer-lock re-acquire; nested Settings/Customize/Controls return via Esc to pause. Pointer lock is requested from the resume click/keypress synchronously.
- **Replay overlay (`ui-replay-follow.png`, `ui-replay-orbit.png`, `ui-replay-free.png`)**: best-in-class UI among menus — timeline with trick tick marks, play/pause, restart, speed 1×/0.5×/0.25×, camera follow/orbit/free, hotkey legend, exit. V enters/exits cleanly; Esc exits replay without pausing; Space/R/B/1-2-3/arrows work. Only Follow-mode render (#5) spoils it.
- **Tutorial panel (`ui-tutorial-step1.png`)** looks great (tape chip, "NICE ONE!" stamp, 9-dot progress, step title/instruction on the left, clear of centre). No skip button (issue #7).

**Weaknesses**
- **Font sizes:** the bottom hint bar (0.64em ≈ 11 px at 1440×900) and some mono labels (collectible chip, level tag, trick card sub-line, footer text) are small; legible on a monitor, marginal on a TV/laptop at distance. Bottom hint line packs 8 clauses and overlaps the speed card at 1.3× scale.
- **Toasts** sit at top-centre, don't clear on screen changes, and stack 2–3 deep (`ui-settings-ingame.png`, several `ch-start-*`).
- **Contrast in-scene:** trick card fades to low opacity over bright ground with "×0.00" mid-flip (`19-kickflip-lookdown.png`); tutorial panel and HUD cards have solid/transparent dark backgrounds so they generally hold up on bright scenes. Bottom panels use dark semi-opaque cards — fine.
- **Title:** `01-title.png` is beautiful; CTA labels and panels are clean at 1440×900 (the "EST. 1998" sticker deliberately overlaps the E of the wordmark).
- **A11y:** headings/aria labels present; keyboard navigation exists via focusable buttons; reduced-motion via motionIntensity=0 (not visually verified in depth). `uiScale` max 1.3 is decent.

---

## 7. Challenge / progression / onboarding review

**What works**
- 25 data-driven challenges across 5 districts (5 each, 8 gated by prerequisites); kinds line/race/collectible/explore/gap/score/combo/grind/manual/trick/precision. Cards expose Goal/Clock/XP and prerequisite copy; starting from the menu teleports to the challenge start, sets the HUD tracker + time + progress bar, and shows world markers (rings + numbered badges + beacons for checkpoints/zones, tapes for collectibles). Marble Warm-Up (`ch-start-plaza-marble-warmup.png`) is a textbook onboarding challenge: three huge numbered rings on an obvious line. Marigold Rush (`ch-start-downtown-marigold-rush.png`) is the best race presentation.
- **Completion loop verified:** "Kickflip the Tide" completed via real input sequence (push → charged ollie → kickflip → land) → toast "CHALLENGE COMPLETE — KICKFLIP THE TIDE · +240 XP", +240 XP, level-up to LV2 "Curb Apprentice", saved to `griptape:save:v1`, dependants unlocked (Planter Pop, Funbox Circuit). Marble Warm-Up completion unlocked Planter Pop; title Skater Pass and Customize reflect XP/level/equips.
- Grind, manual, trick, race, line, gap, precision and collectible trigger logic all exist and mostly worked in probes (grind lock-on + balance, manual entry, kickflip, line checkpoints). Targets/time limits are mostly generous (e.g., Marigold Rush 4 checkpoints/30 s over ~60 m).

**What's weak / broken**
1. **Start-pose QA** (Top #6): North Rail Ledger wall-stall; Eight-Stair Handoff reversed; Forklift Footprint auto-rolls on slope & mislabelled location. Also Waterfront "Sunset Sprint top" and others should be checked with a scripted W-hold.
2. **Gap integrity** (Top #8): Planter Pop and Pier Pressure Drop verified completable by flat-ground ollies; overlap of from-to discs is the root cause.
3. **Dockyard Rail Haul target vs its named rail** (Top #8): 2.5 s impossible on the 10 m apron rail at normal entry speed; only the 14 m loading-dock edges are fair.
4. **Missing feedback:** checkpoints fire no sound/flash/toast (`challenge:progress` has no listener; `checkpoint` cue unused); challenge completion is a toast only (no stats card, no "Next unlocked: …" callout, HUD tracker simply disappears); challenge failure is a short toast. Collectible pickups have audio (`collectible` cue wired) but the collectible HUD chip counts total tapes across all districts (0/4 in HUD vs challenge-specific count — slightly ambiguous).
5. **No fast travel** (Top #9): 20 of 25 challenges are outside Plaza; switching districts means either menu→challenge restart (which only works for challenge starts) or riding connectors. Pause has no map/travel.
6. **Onboarding:** Tutorial step text wrong for manual; no skip; grind step lacks a target/beacon and hides the "pop first" requirement; tutorial ends with no reward/summary besides events. Free-skate 22 s hint is dense and doesn't mention "pop then F".
7. **Clarity of destination in open challenges:** "Dockyard Rail Haul", "Beacon Deck Long Grind", "Wave Pool Combo", "First Bank of Marisol", "Tidewater Balance Test" have no world markers at all (only the start beacon at your feet, which is the bug in #4). That's acceptable for score/trick goals, but for "find the 19 m rail / loading dock edges / Beacon Parking guard rail" the menu card mentions a named landmark the game never labels in-world — a small diegetic sign or highlighted target rail during the challenge would do wonders.
8. **Rewards/progression depth:** levels, 11 decks, wheel colours, clothing colours, achievements; good for a browser game. XP comes from banked score and challenges; unlock thresholds (levels) not visible on title beyond XP bar. No placeholder/unfinished items seen in menus — everything is populated.

---

## 8. Audio review (code / event wiring / instrumented browser — could not listen)

**Verified working**
- `AudioSystem` unlocks lazily on the first pointerdown/keydown; Web Audio instrumentation: 0 contexts before gesture → 1 running context (currentTime advancing) after clicking the title music "next" button; hundreds of `AudioBufferSourceNode`/`OscillatorNode` voices scheduled within a few seconds (music sequencer + ambience beds + SFX). Voice counts step up on push/jump/kickflip/land/marker/challenge start/complete and on UI clicks; music widget cycles tracks live: "WAX POETIC — CURB APPEAL, SKATE PUNK · 172 BPM" → "SIDEWALK RADIO 101.3 — 77 TRANSMISSIONS, BREAKBEAT · 136 BPM" → "SALTLINE — LOW TIDE WHEELS, ALT/SYNTH ROCK · 118 BPM"; play/next/prev buttons work and update the widget. No errors or warnings.
- Event glue is comprehensive: push, jump/pop, land (surface/impact intensity), bail, slide, trick started/completed, grind start/end (surface-aware), manual start, combo banked/lost, marker place/return, collectible, challenge start/complete, tutorial complete, pause/resume ducking; four districts ambience crossfades via listener state; continuous layers (wheel roll per surface, wind, grind loop, slide hiss) fed from `AudioListenerState`; UI cues via delegated button `data-cue`.
- Graph design is sensible: music/sfx/ambience buses → soft-knee compressor → master → destination, live volume ramps; mute/volumes persist; no audio nodes created before unlock; `MusicEngine` uses look-ahead scheduling; `tracks.ts` holds four original patterns with distinct BPM/identity.

**Gaps / risks**
- **Dead cues:** `checkpoint` and `bump` are implemented in `SfxEngine` and documented as manual-only, but no code calls them → passing race checkpoints and hitting walls are silent (no dedicated feedback).
- `trick_start` manual cue is unused (trick:started maps to `flip` whoosh), acceptable.
- Without listening I cannot judge mix balance, loop seams, noise timbre quality, or soundtrack musicality — flagged as a limitation, not a pass.
- Music continues playing (only ducked/movement layers paused) when paused, which is a deliberate choice; ensure pause-menu music isn't distracting in practice.

---

## 9. Quick wins vs larger polish

**Quick wins (hours, high ROI)**
1. Suppress the challenge `start` marker at/inside the player camera (`ChallengeSystem.getWorldMarkers` / `ChallengeMarkers`) — fixes the giant centre pillar on Dockyard Rail Haul, North Rail Ledger, etc.
2. Replay Follow mode: hide the entire rig (or render full third-person rider) instead of hide-head-only (`Game.frameReplay`).
3. Fix North Rail Ledger start (spawn on the terrace with 8–12 m clear run-up), Eight-Stair Handoff yaw = π, Forklift Footprint flat spawn + zone copy; verify with a W-hold start audit test.
4. Gap zones: shrink radii to < half the gap and require take-off→air→landing separation; raise Dockyard Rail Haul target to 1.8 s or lengthen rail; split Street Stories zones 2/3.
5. Tutorial: change manual copy to "Hold C… release to drop" (or make C a true toggle), add a visible SKIP TUTORIAL button/key wired to `stop()/skipStep`, add "pop, then press F" wording + beacon for the grind step.
6. Powerslide tuning pass in `tuning.ts` (carve factor, grip, drift cap, decel) — retune until 0.5 s at 7 m/s keeps ≥70% speed and turns ≤80°.
7. Gate sign backside: two back-to-back planes with a proper back design; fix Waterfront spawn crop (z 71 or arch +0.8 m); move Plaza spawn to (0, 24) yaw +0.25.
8. Subscribe `challenge:progress` → checkpoint sound + toast/flash; call `bump` on wall hits; clear/compact toasts on screen changes; trick card never shows "×0.00" (show progress bar or hide quality until catch).
9. Lift Dockyard asphalt albedo/roughness; reduce cracked-asphalt crack branches in `Materials.ts`; remove glowing cyan bar and fix parking underside material/glare blob; cover the downtown world edge.
10. Add "TRAVEL" district cards to Pause (reuse `bridge.fastTravel`) — instant loop improvement for 20 non-Plaza challenges.
11. Customize description clamp fix + scroll cue; finalize README "Verified limitations".

**Larger polish (days)**
1. **FP body rig v2:** real hoodie sleeves/cuffs + articulated hands; relaxed rest pose; non-occluding leg IK; smooth arm hide; automatic micro glance-down/board-forward framing while airborne/in-trick so the deck and feet read at riding pitch; verify kickflip/360-flip look from default camera.
2. **World detail pass:** facade/window/roof materials on all edge/backlot boxes (downtown skyline, gate approaches); connector surface identity per destination; upgrade parking garage ceiling/deck, gantry crane geometry, arcade frontage, coral-bay pier colour separation; label key rails/ledges with small diegetic signage.
3. **Rendering budget:** reduce shadow casters (~920) and per-prop meshes, consolidate materials, district-local lights instead of 13 global point lights; target <900 calls worst-case (currently 1181–1796 in several headings) and <500 ideal.
4. **Challenge/juice pass:** completion stat card ("Time, Best, +XP, Unlocked: …"), checkpoint chimes, on-screen "next" arrow/landmark hints for grind/score targets; start-pose + trigger-overlap automated validation for all 25 challenges.
5. Optional accessibility: "Hide hands" toggle, larger HUD hint option, colour-blind-safe checkpoint palette (numbered badges already help).

---

## 10. Verification summary

- **Automated scripts (kept outside the repo in `%TEMP%/opencode/qa/`):** boot/title/free-skate; real keyboard W/S/Space/C/T/R/V/Tab/Escape; real mouse LMB/RMB/MMB; deterministic virtual-input probes via `__GRIPTAPE__.advance()`; telemetry for push/carve/brake/powerslide/ollie/grind/manual/bail; 25 challenge starts (8 locked as designed), 2 challenges completed legitimately, 2 gap challenges reproduced as flat-ollie completions; 27 spawn points audited (all grounded, 0 fall-throughs); full menu flows (customize/settings/controls/credits/challenges/tutorial/pause/replay, UI scale 1.0→1.3, reset, persistence, equip→rig colours).
- **District tour:** 5 main spawns × 4 compass directions (20 shots) + 25 landmark/POI shots + 25 challenge-start shots + 51 other gameplay/UI/rig captures = 121 PNGs in `test-results/review/`. Note: `test-results/` was wiped twice by other concurrent processes during this review; the screenshots were restored from a temp backup at the end — if any are missing, they were cleared after this report was written (the backup remains at `%TEMP%/opencode/qa/shots-backup`).
- **Console/runtime health:** zero page errors, console errors, or failed HTTP requests across all runs. No crashes, no softlocks, no NaN. Headless FPS 10–22 (shared machine; not representative — see `docs/PERFORMANCE.md`).
- **Files written:** `docs/QA_REVIEW.md`, `test-results/review/*.png` (121 screenshots). No source, tests, configs or package files were edited by this review. Temp harness scripts live only under `%TEMP%/opencode/qa/`.
- **Limitations:** audio not heard (instrumentation only); mouse-look movement not verifiable via Playwright pointer lock (`injectLook` used); gamepad untested with hardware; performance numbers referenced from deterministic counters and the separate performance report; findings are pinned to the 2026-12-14 build and exact file/line references may drift if fixes land.

---

## 11. Resolution addendum (orchestrator, 2026-12-15)

> This addendum records what changed after the independent review above. The review body is preserved unchanged as the original snapshot; line references and 2026-12-14 screenshots describe that earlier build.

### Top 10 issues — status

| # | Finding | Status | Evidence / notes |
|---|---|---|---|
| 1 | FP board/flip readability & leg framing | **Partially fixed** | Slimmer FP legs, automatic look-ahead, torso hidden looking down, sleeves tuck at steep pitch, relaxed rig pose. Rolling-pitch kickflip still reads mostly through the HUD card; full “board-forward/micro glance-down while airborne” and knee IK remain open (see `docs/CHARACTER_RIGGING_RESEARCH.md` upgrade path). |
| 2 | FP arms/hands placeholder look | **Partially fixed** | Head scale 0.93, sleeve cuffs, relaxed wider hands with finger grouping, spring landing bounce and inertia-driven hand/torso lag (`tests/secondary-motion.test.ts`). Still stylised tube-and-mitten silhouette vs a full sculpted hoodie/articulated fingers. |
| 3 | Powerslide is a spin-out emergency stop | **Fixed** | Grip redirect preserves momentum; powerslide retuned (`carveFactor 1.45`, `grip 0.82`, `decel 0.85`, `minSpeed 2.6`). QA: 0.8 s slide from 7.87 m/s → 4.91 m/s (62%), −192.6° yaw, 39.2° slip; gamepad powerslide 360 verified. |
| 4 | Challenge start beacon spawns inside camera | **Fixed** | Start marker hidden when at/near the player spawn; QA `QA-CH-START` views clear. |
| 5 | Replay Follow shows decapitated rider | **Fixed** | Follow replay hides the rig in first-person mode; third-person recorded replays show complete rider; orbit/free show full chibi rider. |
| 6 | Broken challenge start poses | **Fixed** | North Rail Ledger run-up moved to build 6.2–6.5 m/s; Eight-Stair Handoff yaw corrected; Forklift Footprint flat spawn/zone copy aligned; roll-out/push audit added to `tests/world-integration.test.ts`. |
| 7 | Tutorial manual copy & no skip | **Fixed** | Copy says hold C and release; visible **SKIP TUTORIAL [BACKSPACE]** button + Backspace shortcut under pointer lock; grind copy says pop then F. “Find a Rail” still has no world waypoint (low, documented). |
| 8 | Gap bypass + Dockyard grind + zone overlap | **Fixed** | Gap discs disjoint + take-off height arming; Dockyard Rail Haul target 1.8 s; Street Stories zones separated; challenge reachability/gap tests in `tests/world-integration.test.ts` and `tests/qa-gameplay.test.ts`. |
| 9 | No player-facing fast travel; mirrored sign; tile bleed | **Fixed (travel/signs/connectors)** | Pause menu TRAVEL buttons for all 5 districts (blocked during an active challenge); downtown gate sign mirrored-face fixed; connector aprons use destination materials. No world map/minimap (documented). |
| 10 | Surface materials & skyline placeholders | **Partially fixed** | Plaza promenade switched to polished concrete; industrial asphalt lightened/tiled; downtown backlots got instanced window bands; connector materials fixed. Remaining: pier hue separation, gantry/parking detail, some blank edge boxes. |

### Additional issues from §3

- **Checkpoint feedback:** `challenge:progress` now triggers a checkpoint audio cue and toast (`Game`), with progress deduped per challenge.
- **Dead audio cues:** `checkpoint` cue now called; wall `bump` cue remains optional/unwired.
- **Trick card “CATCH ×0.00”:** hidden until catch quality is meaningful.
- **Toasts:** challenge start/complete feedback compacted; unresolved minor toast stacking on rapid events.
- **Plaza spawn / hint / cancelChallenge / start-marker frames:** spawn at `(0, 0, 24)` yaw `0.3`; hint shortened with pop-then-F wording; `cancelChallenge` resets mode to free/tutorial; start markers suppressed near player.
- **Draw calls / 13 point lights / quality switch hitch:** active district PointLight pool (max 3 instead of 13), shadow-caster pruning, quality switching no longer forces a full material recompile unless shadows toggle. See `docs/PERFORMANCE.md` addendum; 60 FPS on integrated GPU still not achieved.
- **Session markers:** only latest pin is active; no UI to cycle older pins (low, open).
- **Low-severity gameplay QA items F-04..F-09:** documented in `docs/INTEGRATION.md` (session marker cycling, rail-step waypoint, two challenge copy/placement notes, synthetic-impact bail threshold, FP leg visual style, tight North Rail lateral lock margin).

### Fixes driven by gameplay QA defect-watch tests

- **F-01 flat-ground 360:** clean Frontside/Backside 360 (+450 each) off a full-charge flat ollie; 180 still lands switch.
- **F-02 live grind/manual challenge progress:** `hud.challenge.progress` now 1.81 at 1.81 s of a 2.5 s target.
- **F-03 unlock + level-up notifications:** “New challenge unlocked — Funbox Circuit” and “Level up — Lv 2: Curb Apprentice” toasts verified.

### New features added after the review snapshot

- Third-person THPS-style follow camera + **P** toggle/persistence (`src/camera/ThirdPersonCamera.ts`, `e2e/camera-view.spec.ts`).
- THPS Xbox gamepad layout with auto-push, LS carving/air spin, X/Y/B direction tricks, manual flick/latch (`src/input/`, `src/movement/`, `e2e/gamepad-thps.spec.ts`).
- Natural movement/flow pass: momentum-preserving grip, progressive steering, powerslide drift, carve/slope pumping, lower rolling drag, air-spin 360s — `docs/NATURAL_MOVEMENT_RESEARCH.md`.

### Verification on the repaired build

- Vitest: **27 files / 538 tests passed**; strict TypeScript clean; production build succeeds.
- Playwright (system Chrome against preview): orchestrator 5/5; `qa-flows` 16/16; `qa-gameplay` 7/7; `qa-gameplay-findings` 3/3 (all normal passes now); `camera-view` and `gamepad-thps` pass. Zero page/console/HTTP errors.
- Full details: `docs/INTEGRATION.md`, `docs/TASKS.md`, `docs/PERFORMANCE.md` addendum, `test-results/qa-gameplay/QA-GAMEPLAY-REPORT.md`.

---

## OPERATION KICKFLIP - independent visual review addendum

Captures reviewed in `test-results/operation/` (1440x900, headless Chrome + SwiftShader):

- **Title / mode select:** title CTA sits cleanly inside the existing title menu without clipping or overlapping original buttons; mode selector reads as a cohesive comic cover with 6 legible cards at 1280x720 and 1440x900.
- **Campaign screens:** dossier, chapter tabs, lock states, briefing dossier and result screen all follow the zine/paper/ink/coral/marigold language; result card shows rating stamp, stats, spoils and new unlocks without overflow.
- **Gameplay HUD:** first-person capture shows readable top-left objective plate, top-right weapon card, boss/wave panel, radio subtitle, segmented Style Energy, 5 ability slots, health/shield and low-right weapon viewmodel; the board and center view remain unobstructed. Trick+combat capture confirms tricks and firing coexist. Enemy models are clearly legible with warm telegraph rings and readable silhouettes; boss capture shows The Fun Police Commissioner with HUD phase bar at 100%.
- **Garage:** in-world 3D garage is distinct and readable (corrugated teal walls, wood floor, pegboards, posters, lighting, stations); Garage overlay has 10 station cards, tabs for hub/upgrades/trophies/tapes/map and readable upgrade grid with wallet/level locks.
- **Workbench:** flagship 3D bench looks premium - warm wooden desk, pegboard/tool wall, CRT, terminal, flag, posters, trophy shelf, industrial lamp cones, turntable weapon model, left arsenal rail, right live stat readout, bottom 10-tab bar. Paint Booth visibly updates the 3D model and finish/pattern/wear/reactive controls; Collection tab reports 4/36 weapons and 23/120 components at fresh save and offers rarity breakdown for owned items.
- **Freedom Run / upgrade modal:** endless boardwalk mode shows the seeded glowing gate ring, HUD mode plate and persisted lightning weapon skin; Last Board Standing upgrade pick displays three distinct rarity cards with working TAKE IT buttons.

**Issues found during review and fixed:**
- First Freedom Run build reused the flat waterfront boardwalk lane and hit water-edge rails; replaced with a dedicated procedurally dressed descending skyway deck (`FreedomRunCourse.ts`: 155 m radius ring, 32 sloping 15 m-wide segments with guard walls, no in-lane obstacles, 32 seeded gates, grounded at y>140 at start, lap-2 finish warp validated in E2E).
- Real shots at enemies missed because EnemySnapshot feet-origin positions were passed as combat sphere centres; combat targets now use torso centres with generous hit radii, aim assist matches, and E2E asserts real firing records hits/damage. Result reward display no longer double-counts rating bonuses.
- Last Board Standing/Trick or Die waves were wiped by resetRunState in their first browser run -> moved wave generation after mode reset; E2E now clears a wave, picks an upgrade, and advances wave index.
- Workbench animated primary buttons caused Playwright stability retries -> tests force-click animated controls; real pointer clicks work normally.
- QA 8 HUD trick popup flake caused by a real-time wait longer than the 0.30 s kickflip -> QA spec now reads state immediately after synchronous advance.
- Earlier pointer-capture risk is guarded by `navigator.webdriver` check (see main QA notes).

**Remaining low-severity limitations:** Sandbox settings panel is informational (mastery state holds tuning); enemy AI is arena-bounded with no prop pathfinding; Workbench overlay increases bundle size (Vite chunk-size advisory).
