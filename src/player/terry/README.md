# Terry rider model

The GRIPTAPE skater is **Terry**, extracted from the supplied `Terry-Revised.blend`
(Blender 4.5 LTS, `Terry | Pose rig`, 17 bones, 64-frame stride action). It replaces
the earlier procedural hoodie skater in `src/player/RiderBody.ts`.

## What is here

Human opponents in Hunted and Operation Kickflip share a lower-detail version of the rider. `CrowdMesh.ts` reads `crowd.json` and `textures/crowd.webp`; `src/hunted/Wardrobe.ts` shapes the heads, dresses the actors and combines pieces by joint. To regenerate these two assets after changing Terry, run `node --experimental-strip-types scripts/terry/crowd.mjs` and `python scripts/terry/crowd_atlas.py` (Pillow) from the repository root.

| File | Purpose |
|---|---|
| `terryGeometry.ts` | **Generated.** 15 part meshes as base64 typed arrays + material keys, in game rider-relative space (`+X` rider right, `+Y` up, `-Z` forward, metres). |
| `terryTextures.ts` | **Generated.** Vite asset URLs (`new URL(..., import.meta.url)`) + average-colour fallbacks + flat-colour keys (`cap_brim`, `shoe_top`). |
| `terryModel.ts` | Runtime: decodes geometry once (shared typed arrays), builds `BufferGeometry`, creates `MeshStandardMaterial`s, streams textures in the browser (no-op in node). Also builds the small cream sneaker-instep plugs. |
| `textures/` | 25 shipped images: `atlas_head.webp` + `atlas_torso.webp` (baked 2048² colour atlases), 11 limb illustrations (`illust_*.png`) and 12 `inferred reverse` strips (`rev_*.png`). |

## How it is wired into the rig

`RiderBody` keeps its procedural two-bone IK / pose logic, but its bone lengths and joint
offsets now come from Terry's armature (`upper_arm` 0.262/0.261 m, `forearm` 0.260/0.254 m,
`thigh` 0.328/0.329 m, `shin` 0.333/0.334 m; hip joints at y = 0.801, ankles at 0.141,
shoulders at 1.335, skull-base pivot at 1.417, cap top 1.743 m in the standing rest pose).
Every part is attached to one IK group:

| Source (Blender) | Runtime mesh | Pivot / group |
|---|---|---|
| `Terry \| Head through torso` above the neck ring (Z ≥ 1.398) | `terry_head` (+ `TERRY_PARTS.terryHead`) | `headGroup` (1.417 m rest pivot, hidden in first person) |
| `Cap \| rearward brim` | `terry_capBrim` | `headGroup` (hidden in first person) |
| `Terry \| Head through torso` below the neck ring | `terry_torso` | `torsoGroup` (0.80 m rest origin, hidden in first person) |
| `right_upper_arm` / `left_upper_arm` | `terry_upperArmL` / `terry_upperArmR` | `arm_left` / `arm_right` |
| `right_forearm` / `left_forearm` | `terry_forearmL` / `terry_forearmR` | `elbow_left` / `elbow_right` |
| `right_hand` / `left_hand` | `terry_handL` / `terry_handR` | `hand_left` / `hand_right` |
| `right_thigh` / `left_thigh` | `terry_thighL` / `terry_thighR` | `leg_left` / `leg_right` |
| `right_shin` / `left_shin` | `terry_shinL` / `terry_shinR` | `knee_left` / `knee_right` |
| `right_foot` / `left_foot` | `terry_shoeL` / `terry_shoeR` (+ `terry_shoeTop` plug) | `foot_left` / `foot_right` |

Notes:
- "L/R" here are the character's anatomical sides (game `-X` = left). The Blender limb
  *objects* named `right_*` sit on the character's left (viewer-right) and vice versa; the
  export script maps them by their bone vertex groups / `.L`/`.R` bones.
- Limb vertices are pre-rotated into a bone-aligned rest frame (bone pointing down `-Y`) so
  the procedural IK groups can rotate them directly. Torso/head/brim keep world-axis
  orientation relative to their pivots.
- The source "Portrait | continuous collar" material mixes five UV maps / five packed
  textures via `FaceBlend`/`CapBlend`/`SideBlend`/`RearBlend` attributes. The pipeline bakes
  it to one colour atlas per part (Smart UV Project + Cycles diffuse-colour bake). Limb
  meshes keep their two material slots: illustration + inferred-reverse strip.
- `terry_shoeTop` is a 1 cm procedural cream dome in each sneaker collar. The source shoe is
  a cup with a dark interior that reads as a hole from straight above in first-person
  look-down; the plug makes it read as a white sneaker top.
- In first person the torso/head/brim are hidden; the plaid sleeves, hands, jeans and
  sneakers stay visible. FP framing (hip shift, look-down knee pole bowing outward, slimmer
  leg girth) is tuned in `RiderBody.ts` so the deck, shoes and hands stay readable.
- Clothing colour swatches from Customize still persist and tint the 2D UI poster, but the
  baked Terry illustrations keep their own flannel / jeans / sneakers / cap colours. Deck,
  grip, wheel and graphic customization still restyles the procedural skateboard.

## Stats / budget

- 58,592 triangles, 32,792 vertices across 15 parts (head 22,568 tris / torso 8,566 tris /
  cap brim 504 tris; limbs 1,884–3,262 tris each).
- 25 textures (~1.45 MB: atlases ~555 KB WebP + limb PNGs ~900 KB). `terryGeometry.ts`
  is ~1.87 MB of embedded base64 data. The rig builds synchronously in node/browser; in the
  browser each material starts with its texture's average colour and swaps in the streamed
  image via `THREE.TextureLoader`.

## Regenerating

Requires Blender 4.5 LTS (only for `export_terry.py`) and Python 3 with Pillow (for
`pack_terry.py`). The `.blend` is never modified.

```bash
# 1. Extract, bake atlases, decimate, re-pivot (about 1 minute, uses Cycles CPU bake)
blender --background "path/to/Terry-Revised.blend" \
  --python scripts/terry/export_terry.py -- --out ./terry_export

# 2. Compact material groups, convert textures, emit terryGeometry.ts / terryTextures.ts
python scripts/terry/pack_terry.py --export ./terry_export
```

`export_terry.py` writes `geometry_raw.json`, `manifest.json`, `materials_raw.json`,
`images/` (raw packed limb textures) and `textures/` (baked atlases) into the `--out`
folder. `pack_terry.py` writes into `src/player/terry` by default (`--dest` overrides) and
refreshes `textures/`. The output is deterministic: re-running the pipeline reproduced the
same textures byte-for-byte and the same `TERRY_PARTS` data.

Source asset: the supplied `Terry-Revised.blend` (illustrated multi-view Terry model, noted
by its author as an unofficial fan tribute).
