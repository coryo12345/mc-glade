import { hashString, rand3 } from './rng';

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

export interface Palette {
  id: string;
  name: string;
  roles: Record<RoleKey, WeightedBlock[]>;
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
];

export const DEFAULT_PALETTE_ID = PRESET_PALETTES[0].id;

/** Weighted, position-stable pick from a role list. */
export function pickBlock(
  list: WeightedBlock[] | undefined,
  x: number,
  y: number,
  z: number,
  salt = 0,
): string | undefined {
  if (!list || list.length === 0) return undefined;
  if (list.length === 1) return list[0].block;
  let total = 0;
  for (const it of list) total += Math.max(0, it.weight);
  if (total <= 0) return list[0].block;
  let r = rand3(x, y, z, salt) * total;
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
  pick(role: RoleKey, x: number, y: number, z: number, fallback: string): string {
    return pickBlock(this.palette.roles[role], x, y, z, this.seed ^ hashString(role)) ?? fallback;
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
  return { id: p.id, name: p.name, roles };
}
