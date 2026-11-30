import { hashString, rand3, valueNoise3 } from './rng';

export interface WeightedBlock {
  block: string;
  weight: number;
}

export const ROLES = [
  'foundation',
  'wall',
  'accent',
  'trim',
  'window',
  'floor',
  'roofStairs',
  'roofSlab',
  'roofBlock',
  'path',
  'fence',
  'door',
  'light',
  'log',
  'leaves',
] as const;

export type RoleKey = (typeof ROLES)[number];

export const ROLE_INFO: Record<RoleKey, { label: string; hint: string }> = {
  foundation: { label: 'Foundation', hint: 'Plinths, tower bases, chimneys, wall footings' },
  wall: { label: 'Wall', hint: 'Main wall surface' },
  accent: { label: 'Accent / Beams', hint: 'Corner pillars and timber beams (logs get rotated automatically)' },
  trim: { label: 'Trim', hint: 'Wall caps, parapets and sills' },
  window: { label: 'Window', hint: 'Glass panes or bars' },
  floor: { label: 'Floor', hint: 'Interior floors' },
  roofStairs: { label: 'Roof stairs', hint: 'Must be *_stairs blocks' },
  roofSlab: { label: 'Roof slab', hint: 'Ridge caps; should be *_slab blocks' },
  roofBlock: { label: 'Roof block', hint: 'Full blocks for flat roofs and steep spires' },
  path: { label: 'Path', hint: 'Ground-level path blocks' },
  fence: { label: 'Fence', hint: 'Fences or walls for the fence style' },
  door: { label: 'Door', hint: '*_door blocks' },
  light: { label: 'Light', hint: 'Lanterns and torches' },
  log: { label: 'Tree log', hint: 'Tree trunks' },
  leaves: { label: 'Tree leaves', hint: 'Tree canopies and hedges' },
};

/**
 * How a role's blocks are mixed:
 * - `random`: scattered block by block, by weight.
 * - `patches`: clustered into natural-looking blotches, by weight.
 * - `gradient`: the list runs from the bottom of the building to the top (weights set how tall
 *   each band is), with a dithered transition between bands.
 */
export type RoleMode = 'random' | 'patches' | 'gradient';

export const ROLE_MODES: { id: RoleMode; label: string; hint: string }[] = [
  { id: 'random', label: 'Random', hint: 'Scatter blocks individually by weight' },
  { id: 'patches', label: 'Patches', hint: 'Cluster blocks into natural patches by weight' },
  { id: 'gradient', label: 'Gradient', hint: 'First block at the bottom, last at the top; weights set band heights' },
];

export interface Palette {
  id: string;
  name: string;
  roles: Record<RoleKey, WeightedBlock[]>;
  /** Mixing mode per role (missing → random). */
  modes?: Partial<Record<RoleKey, RoleMode>>;
}

const w = (...items: (string | [string, number])[]): WeightedBlock[] =>
  items.map((it) => (typeof it === 'string' ? { block: `minecraft:${it}`, weight: 1 } : { block: `minecraft:${it[0]}`, weight: it[1] }));

export const PRESET_PALETTES: Palette[] = [
  {
    id: 'preset-oak-cottage',
    name: 'Oak Cottage',
    roles: {
      foundation: w(['cobblestone', 3], 'mossy_cobblestone', 'stone'),
      wall: w(['calcite', 3], 'white_terracotta', 'diorite'),
      accent: w('stripped_dark_oak_log'),
      trim: w('spruce_planks'),
      window: w('glass_pane'),
      floor: w('spruce_planks'),
      roofStairs: w(['spruce_stairs', 3], 'dark_oak_stairs'),
      roofSlab: w('spruce_slab'),
      roofBlock: w('spruce_planks'),
      path: w(['dirt_path', 3], 'coarse_dirt', 'gravel'),
      fence: w('oak_fence'),
      door: w('oak_door'),
      light: w('lantern'),
      log: w('oak_log'),
      leaves: w('oak_leaves'),
    },
  },
  {
    id: 'preset-stone-castle',
    name: 'Stone Castle',
    roles: {
      foundation: w(['cobblestone', 2], 'mossy_cobblestone', 'andesite'),
      wall: w(['stone_bricks', 5], 'cracked_stone_bricks', 'mossy_stone_bricks', 'andesite'),
      accent: w('polished_andesite'),
      trim: w('smooth_stone'),
      window: w('iron_bars'),
      floor: w('spruce_planks'),
      roofStairs: w(['deepslate_tile_stairs', 3], 'cobbled_deepslate_stairs'),
      roofSlab: w('deepslate_tile_slab'),
      roofBlock: w('deepslate_tiles'),
      path: w(['cobblestone', 2], 'gravel', 'andesite', 'mossy_cobblestone'),
      fence: w(['cobblestone_wall', 3], 'mossy_cobblestone_wall'),
      door: w('spruce_door'),
      light: w('lantern'),
      log: w('spruce_log'),
      leaves: w('spruce_leaves'),
    },
    modes: { wall: 'patches', path: 'patches' },
  },
  // ---- Medieval town & village -----------------------------------------------------------------
  {
    id: 'preset-market-town',
    name: 'Market Town',
    roles: {
      foundation: w(['cobblestone', 3], 'stone_bricks', 'andesite'),
      wall: w(['white_terracotta', 3], ['calcite', 2], 'mushroom_stem'),
      accent: w('dark_oak_log'),
      trim: w('dark_oak_planks'),
      window: w('glass_pane'),
      floor: w('spruce_planks'),
      roofStairs: w(['brick_stairs', 4], 'granite_stairs'),
      roofSlab: w('brick_slab'),
      roofBlock: w('bricks'),
      path: w(['cobblestone', 3], 'stone', 'andesite', 'gravel'),
      fence: w('dark_oak_fence'),
      door: w('dark_oak_door'),
      light: w('lantern'),
      log: w('oak_log'),
      leaves: w('oak_leaves'),
    },
    modes: { wall: 'patches', path: 'patches' },
  },
  {
    id: 'preset-cobble-spruce',
    name: 'Cobble & Spruce Village',
    roles: {
      foundation: w(['cobblestone', 2], 'mossy_cobblestone', 'stone'),
      // Fieldstone at the bottom of the wall giving way to spruce boards.
      wall: w(['cobblestone', 2], ['stone', 1], ['spruce_planks', 4]),
      accent: w('stripped_spruce_log'),
      trim: w('spruce_planks'),
      window: w('glass_pane'),
      floor: w('spruce_planks'),
      roofStairs: w(['dark_oak_stairs', 3], 'spruce_stairs'),
      roofSlab: w('dark_oak_slab'),
      roofBlock: w('dark_oak_planks'),
      path: w(['gravel', 2], 'coarse_dirt', 'dirt_path', 'cobblestone'),
      fence: w('spruce_fence'),
      door: w('spruce_door'),
      light: w('lantern'),
      log: w('spruce_log'),
      leaves: w('spruce_leaves'),
    },
    modes: { wall: 'gradient', path: 'patches' },
  },
  {
    id: 'preset-burgher',
    name: "Burgher's Row",
    roles: {
      foundation: w(['stone_bricks', 3], 'cracked_stone_bricks'),
      // A stone ground course fading into brickwork.
      wall: w(['stone_bricks', 2], ['bricks', 5]),
      accent: w('stripped_dark_oak_log'),
      trim: w('dark_oak_planks'),
      window: w('glass_pane'),
      floor: w('dark_oak_planks'),
      roofStairs: w(['deepslate_tile_stairs', 3], 'cobbled_deepslate_stairs'),
      roofSlab: w('deepslate_tile_slab'),
      roofBlock: w('deepslate_tiles'),
      path: w(['stone_bricks', 2], 'cobblestone', 'andesite', 'cracked_stone_bricks'),
      fence: w('dark_oak_fence'),
      door: w('spruce_door'),
      light: w('lantern'),
      log: w('dark_oak_log'),
      leaves: w('dark_oak_leaves'),
    },
    modes: { wall: 'gradient', path: 'patches' },
  },
  {
    id: 'preset-thatch-hamlet',
    name: 'Thatch Hamlet',
    roles: {
      foundation: w(['cobblestone', 2], 'mossy_cobblestone'),
      wall: w(['packed_mud', 3], 'mud_bricks'),
      accent: w('oak_log'),
      trim: w('oak_planks'),
      window: w('glass_pane'),
      floor: w('oak_planks'),
      roofStairs: w(['bamboo_mosaic_stairs', 3], 'bamboo_stairs'),
      roofSlab: w('bamboo_mosaic_slab'),
      roofBlock: w('hay_block'),
      path: w(['dirt_path', 3], 'coarse_dirt', 'rooted_dirt'),
      fence: w('oak_fence'),
      door: w('oak_door'),
      light: w('lantern'),
      log: w('oak_log'),
      leaves: w('oak_leaves'),
    },
    modes: { wall: 'patches', path: 'patches' },
  },
  {
    id: 'preset-tuff-hold',
    name: 'Tuff Stronghold',
    roles: {
      foundation: w(['cobbled_deepslate', 2], 'tuff'),
      wall: w(['tuff_bricks', 5], 'tuff', 'polished_tuff'),
      accent: w('chiseled_tuff_bricks'),
      trim: w('polished_tuff'),
      window: w('iron_bars'),
      floor: w('dark_oak_planks'),
      roofStairs: w(['dark_oak_stairs', 3], 'spruce_stairs'),
      roofSlab: w('dark_oak_slab'),
      roofBlock: w('dark_oak_planks'),
      path: w(['tuff', 2], 'cobbled_deepslate', 'gravel'),
      fence: w('tuff_brick_wall'),
      door: w('dark_oak_door'),
      light: w('lantern'),
      log: w('dark_oak_log'),
      leaves: w('dark_oak_leaves'),
    },
    modes: { wall: 'patches', path: 'patches' },
  },
  {
    id: 'preset-royal-capital',
    name: 'Royal Capital',
    roles: {
      foundation: w(['polished_andesite', 2], 'stone_bricks'),
      wall: w(['calcite', 4], 'polished_diorite', 'smooth_quartz'),
      accent: w('stripped_dark_oak_log'),
      trim: w('polished_andesite'),
      window: w(['glass_pane', 3], 'light_blue_stained_glass_pane'),
      floor: w('dark_oak_planks'),
      roofStairs: w('dark_prismarine_stairs'),
      roofSlab: w('dark_prismarine_slab'),
      roofBlock: w('dark_prismarine'),
      path: w(['polished_andesite', 2], 'stone_bricks', 'andesite'),
      fence: w('stone_brick_wall'),
      door: w('dark_oak_door'),
      light: w('lantern'),
      log: w('dark_oak_log'),
      leaves: w('oak_leaves'),
    },
    modes: { wall: 'patches', path: 'patches' },
  },
  // ---- Stone & timber -----------------------------------------------------------------------------
  {
    id: 'preset-timber-inn',
    name: 'Stone & Timber Inn',
    roles: {
      foundation: w(['stone_bricks', 3], 'cobblestone'),
      // A stone ground floor giving way to stripped spruce boards above.
      wall: w(['stone_bricks', 3], ['cobblestone', 1], ['stripped_spruce_wood', 5]),
      accent: w('dark_oak_log'),
      trim: w('spruce_planks'),
      window: w('glass_pane'),
      floor: w('spruce_planks'),
      roofStairs: w(['dark_oak_stairs', 3], 'spruce_stairs'),
      roofSlab: w('dark_oak_slab'),
      roofBlock: w('dark_oak_planks'),
      path: w(['cobblestone', 2], 'gravel', 'stone_bricks', 'mossy_cobblestone'),
      fence: w('dark_oak_fence'),
      door: w('dark_oak_door'),
      light: w('lantern'),
      log: w('oak_log'),
      leaves: w('oak_leaves'),
    },
    modes: { wall: 'gradient', path: 'patches' },
  },
  {
    id: 'preset-fieldstone',
    name: 'Fieldstone Farmhouse',
    roles: {
      foundation: w(['cobblestone', 2], 'mossy_cobblestone'),
      wall: w(['cobblestone', 3], ['andesite', 2], 'stone', 'mossy_cobblestone'),
      accent: w('oak_log'),
      trim: w('oak_planks'),
      window: w('glass_pane'),
      floor: w('oak_planks'),
      roofStairs: w(['oak_stairs', 3], 'spruce_stairs'),
      roofSlab: w('oak_slab'),
      roofBlock: w('oak_planks'),
      path: w(['dirt_path', 3], 'coarse_dirt', 'gravel'),
      fence: w('oak_fence'),
      door: w('oak_door'),
      light: w('lantern'),
      log: w('oak_log'),
      leaves: w('oak_leaves'),
    },
    modes: { wall: 'patches', path: 'patches' },
  },
  {
    id: 'preset-granite-spruce',
    name: 'Granite & Spruce',
    roles: {
      foundation: w(['polished_granite', 2], 'cobblestone'),
      wall: w(['granite', 3], 'polished_granite', 'cobblestone'),
      accent: w('stripped_spruce_log'),
      trim: w('spruce_planks'),
      window: w('glass_pane'),
      floor: w('spruce_planks'),
      roofStairs: w(['spruce_stairs', 3], 'dark_oak_stairs'),
      roofSlab: w('spruce_slab'),
      roofBlock: w('spruce_planks'),
      path: w(['gravel', 2], 'granite', 'coarse_dirt'),
      fence: w('spruce_fence'),
      door: w('spruce_door'),
      light: w('lantern'),
      log: w('spruce_log'),
      leaves: w('spruce_leaves'),
    },
    modes: { wall: 'patches', path: 'patches' },
  },
  {
    id: 'preset-northern-fort',
    name: 'Northern Fort',
    roles: {
      foundation: w(['cobbled_deepslate', 2], 'polished_deepslate'),
      wall: w(['deepslate_bricks', 3], 'cobbled_deepslate', 'cracked_deepslate_bricks'),
      accent: w('stripped_spruce_log'),
      trim: w('spruce_planks'),
      window: w('glass_pane'),
      floor: w('spruce_planks'),
      roofStairs: w(['spruce_stairs', 3], 'dark_oak_stairs'),
      roofSlab: w('spruce_slab'),
      roofBlock: w('spruce_planks'),
      path: w(['cobbled_deepslate', 2], 'gravel', 'tuff'),
      fence: w('cobbled_deepslate_wall'),
      door: w('spruce_door'),
      light: w('lantern'),
      log: w('spruce_log'),
      leaves: w('spruce_leaves'),
    },
    modes: { wall: 'patches', path: 'patches' },
  },
  {
    id: 'preset-ashen-keep',
    name: 'Ashen Keep',
    roles: {
      foundation: w(['blackstone', 2], 'polished_blackstone'),
      wall: w(['polished_blackstone_bricks', 4], 'cracked_polished_blackstone_bricks', 'blackstone'),
      accent: w('stripped_oak_log'),
      trim: w('oak_planks'),
      window: w('iron_bars'),
      floor: w('oak_planks'),
      roofStairs: w(['oak_stairs', 3], 'spruce_stairs'),
      roofSlab: w('oak_slab'),
      roofBlock: w('oak_planks'),
      path: w(['blackstone', 2], 'gravel', 'polished_blackstone'),
      fence: w('polished_blackstone_brick_wall'),
      door: w('oak_door'),
      light: w('lantern'),
      log: w('oak_log'),
      leaves: w('oak_leaves'),
    },
    modes: { wall: 'patches', path: 'patches' },
  },
  {
    id: 'preset-mossy-abbey',
    name: 'Mossy Abbey',
    roles: {
      foundation: w(['mossy_cobblestone', 2], 'cobblestone'),
      // Moss low on the walls, clean stone higher up.
      wall: w(['mossy_stone_bricks', 2], ['stone_bricks', 4], ['cracked_stone_bricks', 1]),
      accent: w('stripped_dark_oak_log'),
      trim: w('dark_oak_planks'),
      window: w(['glass_pane', 3], 'green_stained_glass_pane'),
      floor: w('dark_oak_planks'),
      roofStairs: w(['dark_oak_stairs', 3], 'mossy_stone_brick_stairs'),
      roofSlab: w('dark_oak_slab'),
      roofBlock: w('dark_oak_planks'),
      path: w(['mossy_cobblestone', 2], 'cobblestone', 'moss_block'),
      fence: w('mossy_stone_brick_wall'),
      door: w('dark_oak_door'),
      light: w('lantern'),
      log: w('dark_oak_log'),
      leaves: w('dark_oak_leaves'),
    },
    modes: { wall: 'gradient', path: 'patches' },
  },
  {
    id: 'preset-longhouse',
    name: 'Oak Longhouse',
    roles: {
      foundation: w(['cobblestone', 2], 'mossy_cobblestone', 'stone'),
      wall: w(['stripped_oak_wood', 3], 'oak_planks'),
      accent: w('oak_log'),
      trim: w('spruce_planks'),
      window: w('glass_pane'),
      floor: w('spruce_planks'),
      roofStairs: w(['spruce_stairs', 3], 'dark_oak_stairs'),
      roofSlab: w('spruce_slab'),
      roofBlock: w('spruce_planks'),
      path: w(['coarse_dirt', 2], 'dirt_path', 'gravel'),
      fence: w('spruce_fence'),
      door: w('spruce_door'),
      light: w('lantern'),
      log: w('spruce_log'),
      leaves: w('spruce_leaves'),
    },
    modes: { wall: 'patches', path: 'patches' },
  },
  {
    id: 'preset-smithy',
    name: 'Cobbled Smithy',
    roles: {
      foundation: w(['stone_bricks', 2], 'andesite'),
      wall: w(['cobblestone', 3], 'andesite', 'polished_andesite'),
      accent: w('stripped_dark_oak_log'),
      trim: w('dark_oak_planks'),
      window: w('glass_pane'),
      floor: w('stone_bricks'),
      roofStairs: w(['deepslate_brick_stairs', 3], 'cobbled_deepslate_stairs'),
      roofSlab: w('deepslate_brick_slab'),
      roofBlock: w('deepslate_bricks'),
      path: w(['gravel', 2], 'cobblestone', 'andesite'),
      fence: w('dark_oak_fence'),
      door: w('dark_oak_door'),
      light: w('lantern'),
      log: w('dark_oak_log'),
      leaves: w('dark_oak_leaves'),
    },
    modes: { wall: 'patches', path: 'patches' },
  },
  {
    id: 'preset-birch-chapel',
    name: 'Birch & Diorite Chapel',
    roles: {
      foundation: w(['polished_andesite', 2], 'stone_bricks'),
      wall: w(['polished_diorite', 3], 'diorite', 'calcite'),
      accent: w('stripped_birch_log'),
      trim: w('birch_planks'),
      window: w(['glass_pane', 3], 'light_blue_stained_glass_pane'),
      floor: w('birch_planks'),
      roofStairs: w(['cobblestone_stairs', 2], 'stone_brick_stairs'),
      roofSlab: w('stone_brick_slab'),
      roofBlock: w('stone_bricks'),
      path: w(['gravel', 2], 'polished_andesite', 'andesite'),
      fence: w('birch_fence'),
      door: w('birch_door'),
      light: w('lantern'),
      log: w('birch_log'),
      leaves: w('birch_leaves'),
    },
    modes: { wall: 'patches', path: 'patches' },
  },
  {
    id: 'preset-desert',
    name: 'Desert Sandstone',
    roles: {
      foundation: w('cut_sandstone', 'smooth_sandstone'),
      wall: w(['sandstone', 3], 'smooth_sandstone'),
      accent: w('chiseled_sandstone'),
      trim: w('cut_sandstone'),
      window: w('glass_pane'),
      floor: w('smooth_sandstone'),
      roofStairs: w('smooth_sandstone_stairs'),
      roofSlab: w('smooth_sandstone_slab'),
      roofBlock: w('smooth_sandstone'),
      path: w(['sand', 2], 'smooth_sandstone', 'packed_mud'),
      fence: w('sandstone_wall'),
      door: w('jungle_door'),
      light: w('lantern'),
      log: w('jungle_log'),
      leaves: w('jungle_leaves'),
    },
  },
  {
    id: 'preset-cherry',
    name: 'Cherry Blossom',
    roles: {
      foundation: w(['stone_bricks', 2], 'andesite'),
      wall: w(['calcite', 3], 'white_terracotta'),
      accent: w('stripped_cherry_log'),
      trim: w('cherry_planks'),
      window: w('glass_pane'),
      floor: w('bamboo_planks'),
      roofStairs: w('cherry_stairs'),
      roofSlab: w('cherry_slab'),
      roofBlock: w('cherry_planks'),
      path: w(['packed_mud', 2], 'mud_bricks', 'gravel'),
      fence: w('cherry_fence'),
      door: w('cherry_door'),
      light: w('lantern'),
      log: w('cherry_log'),
      leaves: w('cherry_leaves'),
    },
  },
  {
    id: 'preset-nordic',
    name: 'Nordic Sod',
    roles: {
      foundation: w(['cobblestone', 2], 'stone'),
      wall: w(['spruce_planks', 3], 'stripped_spruce_wood'),
      accent: w('spruce_log'),
      trim: w('dark_oak_planks'),
      window: w('glass_pane'),
      floor: w('spruce_planks'),
      roofStairs: w(['mossy_cobblestone_stairs', 2], 'mossy_stone_brick_stairs'),
      roofSlab: w('mossy_cobblestone_slab'),
      roofBlock: w('moss_block'),
      path: w(['gravel', 2], 'coarse_dirt', 'cobblestone'),
      fence: w('spruce_fence'),
      door: w('spruce_door'),
      light: w('lantern'),
      log: w('spruce_log'),
      leaves: w('spruce_leaves'),
    },
  },
  {
    id: 'preset-gothic',
    name: 'Deepslate Gothic',
    roles: {
      foundation: w('cobbled_deepslate', 'polished_deepslate'),
      wall: w(['deepslate_bricks', 3], 'cracked_deepslate_bricks', 'polished_deepslate'),
      accent: w('deepslate_tiles'),
      trim: w('polished_deepslate'),
      window: w(['glass_pane', 2], 'purple_stained_glass_pane'),
      floor: w('dark_oak_planks'),
      roofStairs: w('polished_blackstone_brick_stairs'),
      roofSlab: w('polished_blackstone_brick_slab'),
      roofBlock: w('polished_blackstone_bricks'),
      path: w(['cobbled_deepslate', 2], 'deepslate_tiles'),
      fence: w('deepslate_brick_wall'),
      door: w('dark_oak_door'),
      light: w('soul_lantern'),
      log: w('dark_oak_log'),
      leaves: w('dark_oak_leaves'),
    },
    modes: { wall: 'patches' },
  },
  {
    id: 'preset-brick-harbor',
    name: 'Brick Harbor',
    roles: {
      foundation: w('stone_bricks', 'andesite'),
      wall: w(['bricks', 4], 'granite'),
      accent: w('stripped_spruce_log'),
      trim: w('smooth_stone'),
      window: w('glass_pane'),
      floor: w('oak_planks'),
      roofStairs: w('dark_prismarine_stairs'),
      roofSlab: w('dark_prismarine_slab'),
      roofBlock: w('dark_prismarine'),
      path: w(['stone_bricks', 2], 'cobblestone', 'andesite'),
      fence: w('spruce_fence'),
      door: w('spruce_door'),
      light: w('lantern'),
      log: w('birch_log'),
      leaves: w('birch_leaves'),
    },
  },
  {
    id: 'preset-mediterranean',
    name: 'Mediterranean Villa',
    roles: {
      foundation: w('smooth_sandstone', 'cut_sandstone'),
      wall: w(['white_concrete', 4], 'smooth_quartz', 'calcite'),
      accent: w('stripped_oak_log'),
      trim: w('smooth_quartz'),
      window: w('glass_pane'),
      floor: w('smooth_sandstone'),
      roofStairs: w(['smooth_red_sandstone_stairs', 3], 'red_sandstone_stairs'),
      roofSlab: w('smooth_red_sandstone_slab'),
      roofBlock: w('smooth_red_sandstone'),
      path: w(['smooth_stone', 2], 'polished_diorite', 'sandstone'),
      fence: w('birch_fence'),
      door: w('birch_door'),
      light: w('lantern'),
      log: w('acacia_log'),
      leaves: w(['azalea_leaves', 2], 'flowering_azalea_leaves'),
    },
    modes: { wall: 'patches', roofStairs: 'patches' },
  },
  {
    id: 'preset-mesa',
    name: 'Mesa Adobe',
    roles: {
      foundation: w('red_sandstone', 'cut_red_sandstone'),
      wall: w(['brown_terracotta', 2], ['orange_terracotta', 2], ['terracotta', 2], ['yellow_terracotta', 1], ['white_terracotta', 1]),
      accent: w('stripped_acacia_log'),
      trim: w('cut_red_sandstone'),
      window: w('glass_pane'),
      floor: w('acacia_planks'),
      roofStairs: w('acacia_stairs'),
      roofSlab: w('acacia_slab'),
      roofBlock: w('acacia_planks'),
      path: w(['red_sand', 2], 'coarse_dirt', 'packed_mud'),
      fence: w('acacia_fence'),
      door: w('acacia_door'),
      light: w('lantern'),
      log: w('acacia_log'),
      leaves: w('acacia_leaves'),
    },
    modes: { wall: 'gradient' },
  },
  {
    id: 'preset-overgrown',
    name: 'Overgrown Keep',
    roles: {
      foundation: w(['mossy_cobblestone', 2], 'cobblestone', 'moss_block'),
      wall: w(['mossy_cobblestone', 2], ['mossy_stone_bricks', 3], ['stone_bricks', 4], ['cracked_stone_bricks', 1]),
      accent: w('stripped_spruce_log'),
      trim: w('mossy_stone_bricks'),
      window: w('iron_bars'),
      floor: w('spruce_planks'),
      roofStairs: w(['mossy_stone_brick_stairs', 2], 'stone_brick_stairs', 'mossy_cobblestone_stairs'),
      roofSlab: w('mossy_stone_brick_slab'),
      roofBlock: w('mossy_stone_bricks'),
      path: w(['moss_block', 2], 'mossy_cobblestone', 'coarse_dirt', 'gravel'),
      fence: w(['mossy_stone_brick_wall', 2], 'mossy_cobblestone_wall'),
      door: w('spruce_door'),
      light: w('lantern'),
      log: w('dark_oak_log'),
      leaves: w(['oak_leaves', 2], 'azalea_leaves'),
    },
    modes: { wall: 'gradient', foundation: 'patches', roofStairs: 'patches', path: 'patches' },
  },
  {
    id: 'preset-copper',
    name: 'Copper Workshop',
    roles: {
      foundation: w('tuff_bricks', 'polished_tuff'),
      wall: w(['bricks', 5], 'mud_bricks'),
      accent: w('stripped_dark_oak_log'),
      trim: w('polished_tuff'),
      window: w('glass_pane'),
      floor: w('dark_oak_planks'),
      roofStairs: w(['waxed_oxidized_cut_copper_stairs', 2], ['waxed_weathered_cut_copper_stairs', 2], 'waxed_exposed_cut_copper_stairs'),
      roofSlab: w('waxed_exposed_cut_copper_slab'),
      roofBlock: w('waxed_weathered_cut_copper'),
      path: w(['polished_tuff', 2], 'tuff', 'gravel'),
      fence: w('tuff_brick_wall'),
      door: w('waxed_copper_door'),
      light: w('lantern'),
      log: w('dark_oak_log'),
      leaves: w('dark_oak_leaves'),
    },
    modes: { roofStairs: 'gradient', wall: 'patches' },
  },
  {
    id: 'preset-mangrove',
    name: 'Mangrove Stilt',
    roles: {
      foundation: w(['mud_bricks', 2], 'packed_mud'),
      wall: w(['mangrove_planks', 3], 'stripped_mangrove_wood'),
      accent: w('mangrove_log'),
      trim: w('stripped_mangrove_wood'),
      window: w('glass_pane'),
      floor: w('mangrove_planks'),
      roofStairs: w(['mud_brick_stairs', 1], ['mangrove_stairs', 2]),
      roofSlab: w('mangrove_slab'),
      roofBlock: w('mangrove_planks'),
      path: w(['mud', 1], ['packed_mud', 2], 'muddy_mangrove_roots'),
      fence: w('mangrove_fence'),
      door: w('mangrove_door'),
      light: w('lantern'),
      log: w('mangrove_log'),
      leaves: w('mangrove_leaves'),
    },
    modes: { roofStairs: 'gradient', path: 'patches' },
  },
  {
    id: 'preset-pale',
    name: 'Pale Manor',
    roles: {
      foundation: w(['cobbled_deepslate', 2], 'deepslate_bricks'),
      wall: w(['pale_oak_planks', 4], 'stripped_pale_oak_wood'),
      accent: w('pale_oak_log'),
      trim: w('resin_bricks'),
      window: w('glass_pane'),
      floor: w('dark_oak_planks'),
      roofStairs: w(['deepslate_tile_stairs', 3], 'cobbled_deepslate_stairs'),
      roofSlab: w('deepslate_tile_slab'),
      roofBlock: w('deepslate_tiles'),
      path: w(['gravel', 2], 'pale_moss_block', 'coarse_dirt'),
      fence: w('pale_oak_fence'),
      door: w('pale_oak_door'),
      light: w('lantern'),
      log: w('pale_oak_log'),
      leaves: w('pale_oak_leaves'),
    },
    modes: { wall: 'patches', path: 'patches' },
  },
  {
    id: 'preset-bamboo',
    name: 'Bamboo Hut',
    roles: {
      foundation: w(['mud_bricks', 2], 'packed_mud'),
      wall: w(['bamboo_planks', 3], 'stripped_bamboo_block'),
      accent: w('bamboo_block'),
      trim: w('bamboo_mosaic'),
      window: w('glass_pane'),
      floor: w('bamboo_mosaic'),
      roofStairs: w(['bamboo_mosaic_stairs', 2], 'bamboo_stairs'),
      roofSlab: w('bamboo_mosaic_slab'),
      roofBlock: w('bamboo_mosaic'),
      path: w(['rooted_dirt', 2], 'coarse_dirt', 'moss_block'),
      fence: w('bamboo_fence'),
      door: w('bamboo_door'),
      light: w('lantern'),
      log: w('jungle_log'),
      leaves: w('jungle_leaves'),
    },
    modes: { path: 'patches' },
  },
  {
    id: 'preset-nether',
    name: 'Nether Bastion',
    roles: {
      foundation: w(['polished_blackstone_bricks', 2], 'blackstone', 'gilded_blackstone'),
      wall: w(['polished_blackstone_bricks', 2], ['nether_bricks', 3], ['red_nether_bricks', 2]),
      accent: w('crimson_stem'),
      trim: w('polished_blackstone'),
      window: w('iron_bars'),
      floor: w('crimson_planks'),
      roofStairs: w(['red_nether_brick_stairs', 2], 'nether_brick_stairs'),
      roofSlab: w('red_nether_brick_slab'),
      roofBlock: w('red_nether_bricks'),
      path: w(['blackstone', 2], 'soul_soil', 'netherrack'),
      fence: w('nether_brick_fence'),
      door: w('crimson_door'),
      light: w(['lantern', 2], 'soul_lantern'),
      log: w('crimson_stem'),
      leaves: w('crimson_hyphae'),
    },
    modes: { wall: 'gradient', path: 'patches' },
  },
  {
    id: 'preset-end',
    name: 'End City',
    roles: {
      foundation: w('end_stone_bricks'),
      wall: w(['purpur_block', 4], 'purpur_pillar'),
      accent: w('purpur_pillar'),
      trim: w('end_stone_bricks'),
      window: w('magenta_stained_glass_pane'),
      floor: w('purpur_block'),
      roofStairs: w('purpur_stairs'),
      roofSlab: w('purpur_slab'),
      roofBlock: w('purpur_block'),
      path: w(['end_stone', 2], 'end_stone_bricks'),
      fence: w('end_stone_brick_wall'),
      door: w('birch_door'),
      light: w('lantern'),
      log: w('stripped_birch_log'),
      leaves: w('flowering_azalea_leaves'),
    },
  },
  {
    id: 'preset-atlantis',
    name: 'Prismarine Atlantis',
    roles: {
      foundation: w('dark_prismarine'),
      wall: w(['prismarine', 2], ['prismarine_bricks', 3]),
      accent: w('dark_prismarine'),
      trim: w('prismarine_bricks'),
      window: w('light_blue_stained_glass_pane'),
      floor: w('dark_prismarine'),
      roofStairs: w(['dark_prismarine_stairs', 1], ['prismarine_brick_stairs', 2]),
      roofSlab: w('prismarine_brick_slab'),
      roofBlock: w('prismarine_bricks'),
      path: w(['sand', 2], 'gravel', 'prismarine'),
      fence: w('prismarine_wall'),
      door: w('warped_door'),
      light: w('sea_lantern'),
      log: w('stripped_warped_stem'),
      leaves: w('azalea_leaves'),
    },
    modes: { wall: 'gradient', roofStairs: 'gradient' },
  },
];

export const DEFAULT_PALETTE_ID = PRESET_PALETTES[0].id;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 0.999999 ? 0.999999 : v);

/**
 * Weighted, position-stable pick from a role list. `t` is the relative height (0 = bottom of
 * the building, 1 = top) used by the gradient mode; without it, gradients fall back to patches.
 */
export function pickBlock(
  list: WeightedBlock[] | undefined,
  x: number,
  y: number,
  z: number,
  salt = 0,
  mode: RoleMode = 'random',
  t?: number,
): string | undefined {
  if (!list || list.length === 0) return undefined;
  if (list.length === 1) return list[0].block;
  let total = 0;
  for (const it of list) total += Math.max(0, it.weight);
  if (total <= 0) return list[0].block;
  let u: number;
  if (mode === 'gradient' && t !== undefined) {
    // Dither the band edges: fine per-block jitter plus a broad wobble so the bands are not flat.
    const n = rand3(x, y, z, salt) - 0.5;
    const wob = valueNoise3(x, y, z, 4, salt ^ 0x51ed) - 0.5;
    u = clamp01(t + n * 0.22 + wob * 0.22);
  } else if (mode === 'patches' || mode === 'gradient') {
    // Value noise piles up around 0.5; stretch it so the weights still roughly hold.
    const n = valueNoise3(x, y, z, 3.2, salt) * 0.65 + valueNoise3(x, y, z, 1.3, salt ^ 0x9e37) * 0.35;
    u = clamp01((n - 0.5) * 2.3 + 0.5 + (rand3(x, y, z, salt) - 0.5) * 0.12);
  } else u = rand3(x, y, z, salt);
  let r = u * total;
  for (const it of list) {
    r -= Math.max(0, it.weight);
    if (r < 0) return it.block;
  }
  return list[list.length - 1].block;
}

export class RolePicker {
  constructor(
    readonly palette: Palette,
    readonly seed = 0,
  ) {}
  pick(role: RoleKey, x: number, y: number, z: number, fallback: string, t?: number): string {
    return pickBlock(this.palette.roles[role], x, y, z, this.seed ^ hashString(role), this.palette.modes?.[role] ?? 'random', t) ?? fallback;
  }
}

export function clonePalette(p: Palette, overrides: Partial<Palette> = {}): Palette {
  return { ...JSON.parse(JSON.stringify(p)), ...overrides };
}

/** Make sure a (possibly user-edited / imported) palette has every role. */
export function normalizePalette(p: Partial<Palette> & { id: string; name: string }): Palette {
  const roles = {} as Record<RoleKey, WeightedBlock[]>;
  for (const r of ROLES) {
    const list = (p.roles as Record<string, WeightedBlock[]> | undefined)?.[r];
    roles[r] = Array.isArray(list)
      ? list.filter((b) => b && typeof b.block === 'string').map((b) => {
          const wt = Number(b.weight);
          return { block: b.block, weight: Number.isFinite(wt) && wt >= 0 ? wt : 1 };
        })
      : clonePalette(PRESET_PALETTES[0]).roles[r];
  }
  const modes: Partial<Record<RoleKey, RoleMode>> = {};
  const rawModes = (p.modes ?? {}) as Record<string, unknown>;
  for (const r of ROLES) {
    const m = rawModes[r];
    if (m === 'patches' || m === 'gradient') modes[r] = m;
  }
  return { id: p.id, name: p.name, roles, modes };
}
