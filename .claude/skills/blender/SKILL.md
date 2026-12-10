---
name: blender
description: Build or change LEXICON OPS 3D models in Blender from Python (headless or through the lexicon-blender MCP) - knives, the first-person hand rig, the soldier body and kit, or any new high-detail asset - export them as GLB and wire them into the game. Use when asked to model, remodel, refine or add a 3D asset, when a model looks low-detail, or when touching tools/blender or public/assets/models/blender.
---

# Blender models for LEXICON OPS

Models are code: each asset is a Python script in `tools/blender/models/` that Blender runs headless. The scripts
write GLB files to `public/assets/models/blender/`, which the game loads at start-up (`src/render/blender.ts`).
Never hand-edit a GLB; change the script and rebuild.

## Build

```
npm run models                      # every script
npm run models -- knives            # one script (file name without .py)
npm run models -- soldier --preview # also render check images into tools/blender/previews/
```

`tools/blender/build.mjs` finds Blender via `BLENDER` or the install folders (Blender 5.2 is at
`C:\Program Files\Blender Foundation\Blender 5.2\blender.exe` on this machine). A script can also be run directly:
`blender -b --factory-startup -P tools/blender/models/<name>.py -- <preview dir> --preview`.

## Conventions (tools/blender/lib.py)

- Metres. Write coordinates in three.js space with `T(x, y, z)` (three y-up, -z forward); the exporter converts.
- `reset()` first, `export_glb(path, skins=...)` last. `preview(png, target, dist, elev, azim)` renders a
  Workbench check image: azim ~150 looks at the front (three -z), azim ~35 at the back.
- Materials only carry a name (and a rough colour for previews). The game swaps them by name:
  - knives: `blade, edge, steel, polymer, blackSteel, polish, g10, liner, bolt, glow` -> `knifeMaterial()` in `src/render/guns.ts`
  - hand: `glove, pad, sleeve` -> `armMats` in `src/player/weapons.ts`
  - soldier kit: `"Kind|role"` (Kind = soldier shader surface: Hard, Nylon, Webbing, Polymer, Rubber, Leather,
    Metal, Lens, Camo; role = palette colour: helmet, kit, kit2, black, boots, gloves, sole, dark) -> `kitPart()` in
    `src/ai/soldier.ts`, which tags each primitive and merges the soldier into one draw call.
- Object names are the lookup keys. glTF turns `:` into `_` (`chest:carrier` -> `chest_carrier`); `kitPart()`
  sanitises for you.
- Useful helpers: `ground_blade` (real flat grind with a crisp shoulder line, optional polished-bevel material),
  `loft` (handle-style superellipse sections), `annulus`, `prism_xy`, `rounded_rect`, `profile_prism`, `bevel`,
  `shade`, `subdivide`, `boolean_cut`, `bezier`, `join`.
- Organic shapes (gloves, hands): skin-modifier tubes from one connected hub -> voxel remesh -> Laplacian smooth
  -> decimate. Conforming pads/patches: a grid shrink-wrapped (NEAREST_SURFACEPOINT) onto the surface, then
  solidify. Skinned rigs: build the armature in the bind pose you see most, weight by distance to bone segments.

## Budgets (the game is a browser FPS)

- First-person hand GLB <= ~1.2 MB (glove ~20k tris); each knife <= ~15k tris.
- Soldier kit <= ~12k tris, soldier body <= ~10k tris (`decimate_to()` targets); Top Secret puts 40 soldiers on
  the map, so keep segments low on small parts.
- Print face counts (`len(o.data.polygons)`) and check the GLB size after a change.

## Wiring a new model into the game

1. Add its file name to `BLENDER_MODELS` in `src/render/blender.ts` (loaded before the raid starts).
2. Get it with `blenderScene(name)` (one shared instance; clone geometry if you need several) and swap materials
   with `swapMaterials()`.
3. Viewmodel objects go on `VIEWMODEL_LAYER` with `frustumCulled = false`.
4. Verify in the running game, not only in previews: the dev server's `__game` handle plus snapshots of the canvas.

## The soldier body (`soldier_body.py`)

Head, face cover, torso, sleeves and trousers with cloth folds, collar, pockets, patches and knee pads as one smooth-
skinned mesh. Rest pose: A-pose 16 degrees, elbows and knees straight; the joint positions are written to
`src/ai/soldierRest.ts` on every build, and `restFrame()` in `src/ai/soldier.ts` must describe the same pose.
Pipeline: superellipse torso loft + skin-modifier limbs -> voxel remesh -> smooth -> noise folds -> decimate; the
head is a sculpted sphere; overlays are `shell()` panels ray-cast round a limb axis (no shrinkwrap shards).
Weights come from bone heat (`ARMATURE_AUTO`); bone names are the game's rig objects (`hips, chest, head, armR,
elbowR, armL, elbowL, legR, shinR, legL, shinL`), at most 4 influences per vertex. In the game `bodyParts()`
pre-deforms the mesh from the rest frames onto the posed rig, and `skinRig()` (src/render/merge.ts) keeps the
mesh's own weights (`mesh.userData.skinBones`). Gear that sits on the body (straps, holster, belt) must clear the
surface: measure widths at a height in Blender before changing limb radii.

## Blender MCP (`tools/blender/mcp/`)

`server.py` is a stdio MCP server (registered as `lexicon-blender`); `bridge.py` runs inside Blender on 127.0.0.1
with a per-session token and a persistent namespace (`bpy`, `bmesh`, `Vector`, `Matrix`, `lib` preloaded).
Tools: `blender_start` (background or `gui`), `blender_python` (assign `result` to return a value),
`blender_scene`, `blender_render` (Workbench PNG returned as an image; azimuth 0 = the model's front),
`blender_model` (runs `models/<name>.py` in the session, export only with `export: true`), `blender_build`,
`blender_status`, `blender_stop`. Typical loop: `blender_model` -> `blender_python` to pose or measure ->
`blender_render` from a few angles -> edit the script -> repeat -> `npm run models -- <name>` -> check in game.

## The rigged knife hand

`hand.py` builds a gloved right hand closed round a knife handle (bind pose = the grip): bones `arm, hand,
thumb1-3, index1-3, middle1-3, ring1-3, pinky1-3, grip`. `src/player/knifeHand.ts` hinges the fingers about their
curl plane, carries ring knives on `pinky1`, and applies spins and throws; `src/player/knives.ts` holds each skin's
hold (`grip`, `tilt`, `diag`, `pose`) and keyframed swings and inspects.
