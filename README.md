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

Every tool has a number key and a letter key (shown on its button).

| Tool | Keys | What it does |
| --- | --- | --- |
| **Select** | 1 · V | Click a building to select it. Drag ● handles to reshape it and ◆ to move it. |
| **House** | 2 · H | Drag a footprint. Settings: floors, floor height, gable/hip/shed/flat roofs, ridge direction, overhang, jettied upper floors, window spacing, timber beams, corner pillars, door side, chimney. |
| **Tower** | 3 · T | Click the centre and drag the radius. Settings: cone (normal or steep) / crenellated / flat roof, windows, door. |
| **Wall** | 4 · L | Click corners, then double-click / Enter to finish. Styles: stone (crenellations, corner posts), fence (posts with lanterns), hedge. |
| **Path** | 5 · P | Click points along the route. Settings: width and natural, ragged edges. |
| **Tree** | 6 · O | Click to plant oak, spruce, birch or cherry trees, or trees made from the palette's log and leaves. Tall broadleaf trees grow branches. |
| **Garden** | 7 · N | Click the centre and drag the size. Styles: meadow (grass, ferns, flowers), flower bed (drifts of flowers, rose bushes), farm (log border, hydrated farmland, water channels, crops), pond (deep middle, lily pads, seagrass, sugar cane and grassy banks). |
| **Attach** | 8 · C | Click a house or tower to attach a feature (see below). Press C again, `[` / `]`, or Shift+1–7 to switch feature. |
| **Block** | 9 · B | Place any block from the game, with automatic facing, axis and half. Shift+click erases, Alt+click picks a block. |
| **Erase** | 0 · X | Click or drag to remove blocks. |

With a building selected, **R** rerolls its random variation and **Shift+R** shuffles its style: a
new roof, details and set of attached features, keeping the footprint and palette.

**Ctrl/Cmd+A** selects everything, and **Shift+click** (in the view or the scene list) adds or
removes shapes from the selection. A selected group moves together with its ◆ handle, and Delete,
Ctrl+D, R, Shift+R, F and the palette picker apply to all of it.

### Walk mode

Press **M** (or **Walk** in the top bar) to explore your build in first person with Minecraft's
camera and physics: the same walking, sprinting and sneaking speeds, jump height, gravity, half-block
step-up and creative flight. Blocks have their real collision shapes: you step up slabs and stairs,
can't jump fences, walk through open doors and gates, climb ladders and swim in ponds. Doors you
open or close while walking go back to how they were when you return to building.

| Key | Action |
| --- | --- |
| Mouse | Look (click the view to capture the mouse) |
| W A S D | Move |
| Space | Jump · double-tap to start/stop flying · rise while flying |
| Shift | Sneak (won't walk off edges) · descend while flying |
| W twice, or hold R | Sprint |
| Right-click | Open/close a door, trapdoor or fence gate (wooden ones, as in Minecraft) |
| Esc | Release the mouse; Esc again (or M) goes back to building |

### Interiors

Every house and tower is furnished inside. Select one and press **Interior** in the side bar (or
**I**) to look in:

- **Dollhouse** shows the building with its roof and the walls facing you cut away; pick a floor
  to see everything up to it. **Floor plan** looks straight down on one floor, with each room
  coloured by what it is.
- Floors are found from the building itself: every storey, jettied upper floors, and the attic under
  a gable or hip roof. Towers get a floor every six blocks.
- Each floor is split into roomy rooms (at least 4 blocks across, sometimes around an entrance
  hall). Most rooms are divided by walls, with doors or open doorways so every room can be reached;
  now and then two rooms meet open plan, under a beam, or through a wide archway (never washrooms
  or bedrooms). Every floor has a way up: straight stairs along a wall, a ladder (on a wall, or on a
  post when there's no wall), or spiral stairs that wind all the way up a tower. Stair openings
  get railings.
- Rooms are furnished by type: living room (fireplace, sofa, armchairs), kitchen (stove, counter,
  sink, table), dining room, bedroom (bed, nightstand, wardrobe, chest), cottage room (all in one),
  library, study, workshop, storage, washroom, hall, alchemy lab and guard room. Furniture uses the
  palette's wood, keeps doorways and stair ends reachable, and stays clear of windows. Every room
  gets lamps.

| Tool | Key | |
| --- | --- | --- |
| Look | 1 | Drag to orbit. Click a room's name to change what it is (or set it back to automatic). |
| Walls | 2 | Drag across the floor to draw a wall; start on a wall to take it away. |
| Doors | 3 | Click a wall: door → open doorway → none. Outside walls too. |
| Opening | 4 | Click a wall between rooms: open plan → beam → wide archway → full wall. |
| Stairs | 5 | Press and drag the way the stairs climb (Shift keeps the old ones). |
| Ladder | 6 | Click next to a wall (or anywhere, on a post). |
| Spiral | 7 | Click the middle of a free 3×3 area; click again to turn it. |
| Erase | 8 | Remove walls, doors and stairs. |

**Randomize** gives a floor (or the whole building) a new automatic layout; **Clear** empties it,
keeping the stairs, so you can draw your own rooms. **Refurnish** keeps the rooms and picks new
furniture; **Furniture** sets how full rooms are. Floors you haven't touched follow the building
when you resize it. Tab switches views, PgUp / PgDn change floors and Esc goes back.

### Attached features

The **Attach** tool adds features to houses and towers. Hover a wall to see an outline of where it
will go (red if it doesn't fit there), and click to attach it.

| Feature | On | |
| --- | --- | --- |
| Porch | houses, towers | Covered ground-floor porch with a deck, posts, railing and a hanging lantern. |
| Balcony | houses | Railed balcony on an upper floor, on brackets, with a door out. |
| Bay window | houses, towers | Glazed box on any floor that opens into the room behind; corbelled on upper floors. |
| Dormer | houses | Gabled window cut into a gable or hip roof slope. |
| Lean-to | houses, towers | One-storey annex with a shed roof, opened into the main building. |
| Turret | houses | Round turret on a wall or corner, corbelled out from an upper floor and rising above the eaves. |
| Gallery | towers | Railed walkway around a tower with a door out. |

Features belong to their building: they move, resize and change palette with it. Select a building
to see its features in the side bar, where you can change each one's wall, size and floor, remove
it, or add more. Click a feature in the 3D view to jump to it, drag its green handle to slide it
along the wall (or round the corner onto another wall), and press Del to remove it.

Each feature is generated as a separate part of the building and joined with the same rules that
merge overlapping buildings. So a bay window or lean-to opens into the room behind it, a dormer cuts
into the roof, and a turret rises out of the eaves, whatever the building looks like.

### Details and variation

- **Houses** have a *Details* setting. *Cozy* adds open-trapdoor shutters, flower boxes with potted
  plants, a lantern and doorstep by the door, hanging lamps inside each floor and some grass and
  flowers around the base. *Lush* adds all of these on every floor, plus bushes. Each house picks
  its own mix from its seed, so a row of cozy houses doesn't look identical.
- **Weathering** (houses, towers, walls; 0–3) swaps in mossy and cracked variants in natural patches
  and hangs vine curtains from exposed walls. All vines are attached to a solid block, so they
  survive in game.
- **Towers** can fly a two-colour pennant on a flagpole (colours and direction vary) and get lanterns by the door. Turrets have their own **Flag** toggle.
- **Jettied** houses build their upper floors one block wider than the ground floor, carried on
  stair brackets, like a timber-framed town house.
- **Shed roofs** slope gently (half a block per row) up toward the side you choose.
- **Paths** can get lamp posts every 8 blocks and grass and flowers along their edges.

Every decoration is a real block that exports with the build. Fireflies and window glow are visual
only. Chimneys are topped with a lit campfire boxed in by open trapdoors, so they smoke in game too.

Shapes stay **parametric**. Select one at any time to change its parameters or palette, or to reroll
its random variation. Manual block edits are layered on top of shapes.

### Merging buildings

Houses and towers that overlap or touch **merge into one building**. Each building knows its
interior volume (its rooms plus the attic space under the roof), and anything another shape puts
inside that volume is left out. As a result:

- walls running through another building's rooms disappear, so the rooms join up;
- roofs intersect properly: a cross wing's roof runs into the main roof and forms valleys instead of
  poking through it, and a tower rises out of a roof;
- buildings sharing a wall line, or standing wall to wall, lose the wall between them, with the floor
  patched where floors meet on both sides;
- garden walls, paths and plants that run into a building stop at its walls;
- where a lower roof meets a taller neighbour's wall, the roof stops at the wall instead of cutting
  into it, and any roof edge left standing in front of the neighbour's wall is trimmed away;
- openings are only made between rooms: never through roofs, never where a floor meets a room at a
  different height, and never where the wall touches open air (as where two round towers meet).

Where the interiors themselves overlap (for example, floors at different heights), shapes later in
the scene list win. Use the ↑/↓ buttons to reorder them.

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

Each role also has a **mix mode** that controls shading:

- **Random** scatters the blocks one by one, by weight.
- **Patches** clusters them into natural-looking blotches (moss creeping over stone, weathered planks).
- **Gradient** runs the list from the bottom of the building to the top, with dithered transitions.
  Weights set how tall each band is, and the ‹ button reorders the list. Walls blend from foundation
  to eaves, and roofs from the eaves to the ridge.


Open **Palettes** to edit them. You can add any block from your Minecraft version (searchable, with
icons), set weights and mix modes, duplicate presets, and import/export palettes as JSON. Thirty-two
presets are included: Oak Cottage, Stone Castle, then six medieval town and village palettes (Market
Town with plaster, dark oak beams and brick-tile roofs; Cobble & Spruce Village with fieldstone fading
into boards; Burgher's Row with a stone course fading into brick; Thatch Hamlet with cob walls and
thatch; Tuff Stronghold; Royal Capital with pale stone and teal roofs), nine stone-and-timber
palettes (Stone & Timber Inn, Fieldstone Farmhouse, Granite & Spruce, Northern Fort, Ashen Keep, Mossy
Abbey, Oak Longhouse, Cobbled Smithy, Birch & Diorite Chapel), then Desert Sandstone, Cherry
Blossom, Nordic Sod, Deepslate Gothic, Brick Harbor, Mediterranean Villa, Mesa Adobe (banded terracotta), Overgrown Keep (moss fading
up the walls), Copper Workshop (patina gradient roof), Mangrove Stilt, Pale Manor, Bamboo Hut, Nether
Bastion, End City and Prismarine Atlantis. Presets added in an update show up in your palette list
automatically, next to their neighbours; presets you delete stay deleted until you press **Reset
presets**, which brings every built-in palette back (your own palettes are kept). Edits update the 3D view live. Blocks that don't exist in the loaded version are
outlined red.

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
  only the shapes whose parameters or palette changed (cached by content), composes the voxel world
  (merging buildings by their interior volumes), and runs Minecraft's neighbour rules. Only the 16³ chunks that changed get re-meshed.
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

`SWEEP=1 npx vitest run test/sweep-features.test.ts test/sweep-merges.test.ts` runs two slower
checks over thousands of feature placements and overlapping-building combinations, and writes any
case where outside air reaches inside a building to `sweep-*.txt` (they should list none).
