# GRIPTAPE — Game Design & Art Direction

## Player fantasy
You are a skater in Marisol Bay at golden hour, seeing the city through your own eyes: hands loose, board alive under your feet, city flowing past. The first 30 seconds should already feel fast and free — push, carve, pop an ollie, discover a ledge, try a flip. No tutorial gate.

## Feel pillars
1. **Flow** — momentum carries through carves, transitions, grinds, manuals and tricks. Never fight the controls to keep speed.
2. **Weight** — low camera, compression on push/landing, visible board + feet, satisfying pop timing, momentum-based carve.
3. **Expression** — lines can be chained endlessly: ledge → ollie → kickflip → grind → manual → bank.
4. **Readability** — golden-hour key light, colored ledges/rails, open sight lines, clear run-ups and landings; you can read a line at 12 m/s.
5. **Risk/reward** — combos grow multipliers; bank clean landings; bail costs style and points; session markers make hard lines retryable.

## Core loop
Cruise → carve a line → charge + pop → flip/spin/grab → land clean → chain into grind/manual → bank combo → chase a challenge → unlock decks → pick a new line or district. Instant return to session marker (R) after placing one (T).

## Controls (default)
| Input | Action |
|---|---|
| W | Push / accelerate |
| S | Brake |
| A / D | Carve left / right |
| Shift | Powerslide |
| Space (hold, release) | Crouch & charge / release to ollie |
| Mouse | Look around |
| Left click | Kickflip |
| Right click | Heelflip |
| Middle click or B | Pop shove-it (steer → frontside shove-it) |
| Left+Middle (together/quick) | 360 Flip |
| Right+Middle (together/quick) | Varial Kickflip |
| Q / E | Spin body left / right in air (180/360/540) |
| G | Grab (hold in air; steer to switch Indy/Melon) |
| F | Grind / lock onto rail (A/D/C/X at entry select Boardslide/Crooked/5-0/Nosegrind; default 50-50) |
| C / X | Manual / Nose manual |
| N | Switch stance |
| T | Place session marker |
| R | Return to active session marker |
| V | Replay last seconds |
| P | Switch first-person / THPS-style third-person camera (persisted) |
| Tab | Challenges |
| H | Restart tutorial |
| Backspace | Skip the active tutorial (also HUD SKIP button when cursor is free) |
| Esc | Pause / release mouse |
| Gamepad (THPS Xbox) | Auto-push when pad active; LS/D-pad carve, air-spin, balance and trick direction; RS camera; A ollie/charge; X flip selector (Kickflip/Heelflip/Pop Shove-it/360 Flip/Varial); B grab; Y grind; LB spin-left/powerslide; RB spin-right/brake; LT hold manual (or LS Up→Down flick; Down→Up nose manual); RT switch stance; L3/R3 markers; Start pause; Back challenges |

Bindings are defined in code and persisted locally; Pause has district fast-travel buttons. Browser defaults (Tab, Space, arrows, right-click menu, middle-click autoscroll) are suppressed while playing. Full pad layout: `README.md`.

## Movement targets (tuned for flow — see `docs/NATURAL_MOVEMENT_RESEARCH.md`)
- Push cruise 6–10 m/s within ~2 s; fast 10–14 m/s with slopes/pumping; downhill 18+ m/s. Gamepad auto-cruise ~8.6 m/s.
- Ollie apex ~0.35 m minimum pop to ~0.95 m fully charged (0.62 s hold); flat full-charge airtime ~0.67 s allows a clean 360 spin.
- Jump buffer 135 ms; coyote 105 ms; powerslide entry ≥ 2.6 m/s; fixed sim 120 Hz.
- Carve is momentum-preserving and grippy with progressive steering (`carveRate 3.1`, `steerResponseRate 9 /s`, `carveFlowAccel 0.42`); powerslide drifts with sharper carve, controlled slip and moderate scrub; holding S/RB brakes strongly (`brakeDecel 6.8`).
- Grind/Manual balance is a forgiving inverted pendulum (centered, steer corrects, fails when pushed past ±1). Gamepad manuals latch until pop/brake/LB/bail.
- Landing allows 180/360 rotations (180 lands switch, 360 lands regular); residual > ~35° or vertical impact > 13.2 m/s bails. Clean landings keep 98.5% speed.
- Bail auto-recovers in ~1.2 s to last safe grounded pose (never softlock).

## Scoring summary
- Trick base points × quality; combo multiplier grows +0.5 per entry up to 12×; repeats lose value; category variety bonus; grinds/manuals accrue points per second; clean landing starts a short grace window before the combo banks; bailing loses the combo and subtracts a 200-point penalty (floor 0).
- XP from banked score and challenges; levels unlock deck skins and wheel colors; personal bests tracked locally.

## World — Marisol Bay
Five connected districts, all at local ground y=0 (world centers in `src/config/districts.ts`):

| District | Center | Identity | Signature features |
|---|---|---|---|
| Embarcadero Plaza (`plaza`) | (0,0,0) | Sun-baked terracotta/marble civic plaza, paper lanterns, mural wall, palm-lined promenade | 5-stair handrail, 3-stair, long marble ledges, fountain ring, banks, manual pads, planter gaps, bus-stop ledge, kiosk |
| Tidewater Skatepark (`park`) | (-108,0,0) | Pastel concrete wave park, sea-green coping, painted lines | Quarter pipes (one 2.2–2.6 m with extension), half-pipe/spine, bowl/bowl corner, funbox, pyramid, flat bars, manual pads, roll-in |
| Dockyard Works (`industrial`) | (108,0,14) | Rust-red brick warehouses, teal shipping containers, yellow gantries, cracked asphalt | Loading docks (drop 1.2–2.4 m), container gap line, long industrial rail, low rail, pipe ledge, elevated catwalk path, big gap |
| Marigold Street (`downtown`) | (0,0,-104) | Busy street corridor with neon storefronts, awnings, faded theatre, parking structure | 8-stair hubba + handrail, sloped street, bus shelter ledge, benches, loading bay, alley shortcut with ledge, parking deck ledge |
| Coral Bay Boardwalk (`waterfront`) | (0,0,104) | Wooden boardwalk, teal sea wall, coral/sunset palette, palms, pier | Long seaside handrail, downhill boardwalk sprint, seawall ledge, pier funbox, beach ramp, look-out platforms, kiosk roof line |

Connectors: `src/world/World.ts` adds base ground, avenues/bridges between the five centers, street props, trees and palms along connectors, plus district-entry detection. Each district keeps the listed gates open.

## Art direction — "Golden Hour Skate Zine"
- **Mood:** late-90s/early-2000s skate video meets sun-bleached coastal city; analog warmth, saturated street art, bold graphics, healthy concrete wear. Confident, hand-made, never corporate.
- **Light:** low warm sun from the west-southwest (#ffd2a1), cool teal sky fill (#7fb8c9 / #2f6878), ACES filmic tone mapping, exposure ~1.05. Shadows soft, warm rim highlights on railings and ledges.
- **Palette:**
  - Sun / highlight: `#ffd7a0`, `#ffb067`, `#f4e3c4`
  - Sky: horizon `#ffcf9e` → mid `#f7a477` → zenith `#2e667c`
  - Cool shadow: `#244656`, `#385a66`, `#18303a`
  - Coral / brick: `#e5613f`, `#c94833`, `#a8412f`
  - Teal / sea: `#1f8a8c`, `#2f8f9a`, `#8fd0c8`
  - Marigold: `#f2b33d`, `#ffd166`
  - Street-art accents: hot pink `#e3437a`, electric purple `#7a3ea8`, acid lime `#b9d44a`, cream `#f5ead6`, ink `#1a1615`.
- **Surface language:** warm stucco + brick + terracotta; cool weathered concrete; veined warm marble; rich wood boardwalk; brushed steel rails with bright specular; saturated hand-painted signs, wheatpaste posters, stencil tags, skate stickers; subtle grime and stains at bases; crisp readable silhouettes.
- **Brands / world flavor (original, use freely):** GRIPTAPE (game + deck brand), Marisol Bay, Embarcadero Plaza, Tidewater, Dockyard Works, Marigold Street, Coral Bay, Curb Appeal Skates, Wax Poetic Wax, Low Tide Wheels, Sidewalk Radio 101.3, Marigold Hardware, 77 Transmissions, Poe & Co. Coffee, Kook Proof Sunscreen, Grit & Gold Burgers, Saltline Supply, Rustline Fabrication, Beacon Parking, Coral Bay Kites.
- **UI identity:** skate zine / VHS / late-90s skate mag: condensed heavy sans for display (Impact, Haettenschweiler, 'Arial Narrow Bold', sans-serif), editorial serif accents (Georgia), monospace data; cream paper, ink black, coral and marigold accents, teal data glow; sticker badges, torn edges, marker underlines, halftone dot patterns via CSS. No glassmorphism dashboards, no bootstrap cards, no neon-purple AI gradients.

## Audio direction
- Board sounds: real-ish synthesized rolling rumble (surface filtered noise), tail pop (woody click + noise burst), wheel catch, landing thump (low sine thump + noise), metal grind (resonant bandpass squeal + gritty noise), concrete grind (dry scrape), powerslide hiss, wind rush, bail clatter.
- Ambience: each district has a soundscape (plaza: traffic + distant music + gulls; park: wind + kids/sea; industrial: machinery clanks + wind + gulls; downtown: traffic + shop hum + horns; waterfront: waves + gulls + breeze). Crossfade by district.
- Music: 4 original procedural pieces (no external assets): "Wax Poetic" — skate punk ~172 BPM; "Sidewalk Radio" — breakbeat ~136 BPM; "Marigold Nights" — lo-fi hip-hop ~86 BPM; "Saltline" — alternative/synth rock ~118 BPM. Scheduler-driven, groove-first, loop seamlessly, switchable, volume-controlled.

## Accessibility & settings
Mouse sensitivity, invert Y, FOV 72–112, motion intensity (0–1.5) scaling FOV kick/roll/bob, camera roll toggle, head bob toggle, speedometer, hints, FPS, quality (low/medium/high/ultra), master/music/SFX volumes, mute, units, UI scale, reset settings. Camera never spins through board flips; horizon roll is subtle and optional. Reduced motion supported via motion intensity 0.

## Progression
Challenges (≥22) across all districts, 10+ unlockable original deck designs, wheel colors, clothing colors, achievements, personal bests, XP levels with titles. Local persistence with versioned save; reset option. Session markers let players self-author checkpoints anywhere. Replay captures the last 24 s at 60 Hz with follow/orbit/free cameras, slow-mo and scrubbing.
