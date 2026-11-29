# MC Glade

A cozy, [Tiny Glade](https://tinyglade.com/)-style building tool for Minecraft that runs in your browser.
You drag out houses, towers, walls, paths and trees, and they generate as real Minecraft blocks.
Every block uses the models and textures from **your own Minecraft install**. Builds export as
**Litematica** (`.litematic`) or **WorldEdit/Sponge** (`.schem`) schematics.

![MC Glade](docs/screenshot.png)

## Quick start

```bash
npm install
npm run dev          # http://127.0.0.1:5173
```

or build it and serve it as a single local app:

```bash
npm start                                   # builds, then serves on http://localhost:5174
npm start -- --minecraft "D:\Games\.minecraft"   # point at a non-default install
```

On startup MC Glade looks for Minecraft in the default location (`%APPDATA%\.minecraft`,
`~/Library/Application Support/minecraft` or `~/.minecraft`), or the folder from `--minecraft` / the
`MC_DIR` environment variable. It loads the newest installed release automatically. Use the
**Minecraft …** button in the top bar to change the folder, pick another version, or stack resource
packs from your `resourcepacks` folder on top. Modded profiles (Fabric, Forge, OptiFine) work too: they
fall back to the vanilla jar they inherit from.

If the local server isn't available (e.g. you only have the static `dist/`), use **Pick .jar / .zip
files…** in the same dialog and choose a client jar such as `.minecraft/versions/1.21.4/1.21.4.jar`.
All files are read locally and nothing is uploaded anywhere.

## Building

| Tool | What it does |
| --- | --- |
| **Select** (1) | Click a building to select it. Drag ● handles to reshape it and ◆ to move it. |
| **House** (2) | Drag a footprint. Settings: floors, floor height, gable/hip/flat roofs, ridge direction, overhang, window spacing, timber beams, corner pillars, door side, chimney. |
| **Tower** (3) | Click the centre and drag the radius. Settings: cone (normal or steep) / crenellated / flat roof, windows, door. |
| **Wall** (4) | Click corners, then double-click / Enter to finish. Styles: stone (crenellations, corner posts), fence (posts with lanterns), hedge. |
| **Path** (5) | Click points along the route. Settings: width and natural, ragged edges. |
| **Tree** (6) | Click to plant oak, spruce, birch or cherry trees, or trees made from the palette's log and leaves. Tall broadleaf trees grow branches. |
| **Garden** (7) | Click the centre and drag the size. Styles: meadow (grass, ferns, flowers), flower bed (drifts of flowers, rose bushes), farm (log border, hydrated farmland, water channels, crops), pond (deep middle, lily pads, seagrass, sugar cane and grassy banks). |
| **Block** (8) | Place any block from the game, with automatic facing, axis and half. Shift+click erases, Alt+click picks a block. |
| **Erase** (9) | Click or drag to remove blocks. |

### Details and variation

- **Houses** have a *Details* setting. *Cozy* adds open-trapdoor shutters, flower boxes with potted
  plants, a lantern and doorstep by the door, hanging lamps inside each floor and some grass and
  flowers around the base. *Lush* adds all of these on every floor, plus bushes. Each house picks
  its own mix from its seed, so a row of cozy houses doesn't look identical.
- **Weathering** (houses, towers, walls; 0–3) swaps in mossy and cracked variants in natural patches
  and hangs vine curtains from exposed walls. All vines are attached to a solid block, so they
  survive in game.
- **Towers** can fly a wool flag (colour varies) and get lanterns by the door.
- **Paths** can get lamp posts every 8 blocks and grass and flowers along their edges.

Every decoration is a real block that exports with the build. Chimney smoke, fireflies and window
glow are visual only.

Shapes stay **parametric**. Select one at any time to change its parameters or palette, or to reroll
its random variation. Shapes later in the scene list win where they overlap; use the ↑/↓ buttons to
reorder them. Manual block edits are layered on top of shapes.

### Time of day and weather

The bar at the bottom left sets the time of day (or plays a day cycle) and the weather: clear,
cloudy, rain, snow or fog. At night, lanterns, torches and other light blocks glow and light their
surroundings, lit windows glow warm and fireflies drift over gardens. Snow slowly settles on roofs
and the ground, and rain darkens surfaces. These are view settings only: they are never exported.

Camera: right-drag to orbit, middle-drag to pan, wheel to zoom (toward the cursor), WASD to move,
Q/E to rotate, F to frame. Ctrl+Z / Ctrl+Y undo and redo. Your work autosaves in the browser. Use
Save/Open for `.mcglade.json` project files, which include the palettes they use.

## Custom block palettes

A palette maps building **roles** (foundation, wall, accent/beams, trim, window, floor, roof stairs,
roof slab, roof block, path, fence, door, light, tree log, tree leaves) to a **weighted list of
blocks**. For example, walls could be `stone_bricks ×5, cracked_stone_bricks ×1, mossy_stone_bricks ×1`.
The weighted mix is deterministic per block position, so a build looks the same every time it
regenerates.

Open **Palettes** to edit them. You can add any block from your Minecraft version (searchable, with
icons), set weights, duplicate presets, and import/export palettes as JSON. Seven presets are included
(Oak Cottage, Stone Castle, Desert Sandstone, Cherry Blossom, Nordic Sod, Deepslate Gothic, Brick
Harbor). Edits update the 3D view live. Blocks that don't exist in the loaded version are outlined red.

## Export

**Export** shows the build's size, a material list (in stacks, copyable) and a warning for blocks
your version doesn't have. It downloads:

- **`.litematic`** (Litematica schematic format v6, which current Litematica releases load). The data
  version is taken from the loaded jar's `version.json`.
- **`.schem`** (Sponge schematic v2, for WorldEdit / FAWE).

Block states are exported in full: stair corners, fence/wall/pane connections, log axes, door halves,
and persistent leaves (so trees don't decay).

## How it works

```
src/
  core/        block states, sparse voxel world, palettes, deterministic RNG,
               neighbour post-processing (stair shapes, fence/wall/pane connections)
  gen/         parametric shapes and their generators (house, tower, wall, path, tree),
               scene composition with per-shape caching
  export/      NBT writer/reader, Litematica + Sponge writers
  mc/          jar/zip extraction, blockstate variant & multipart selection, model parent
               resolution, element baking (rotations, uvlock, face UVs), texture atlas
  render/      chunked mesher (face culling, ambient occlusion, tints) and the three.js view
  ui/          panels, dialogs, block picker, palette editor
server/        tiny local HTTP API that serves jars/resource packs from the Minecraft folder
```

- The scene is a list of **shapes** (pure data) plus manual **edits**. Any change regenerates
  only the shapes whose parameters or palette changed (cached by content), composes the voxel world,
  and runs Minecraft's neighbour rules. Only the 16³ chunks that changed get re-meshed.
- Block rendering follows Minecraft's own pipeline: blockstate → variants/multipart → model parents →
  elements → quads, using the textures from the jar in a padded, mip-mapped atlas. Blocks drawn by
  entity renderers (chests, signs, beds) are shown as a simple box using their particle texture.

## Development

```bash
npm test           # vitest: generators, post-processing, NBT/Litematica round-trips, model baking
npm run typecheck
```

When a Minecraft install is present, the test suite also bakes every block state of the newest local
jar and checks that every preset palette block exists in it. Set `MC_JAR=/path/to/client.jar` to pick
the jar explicitly.
