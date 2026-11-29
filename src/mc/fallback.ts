// Built-in approximate block shapes and colours used until real Minecraft assets are loaded.

import { blockName, isDoor, isFence, isPane, isSlab, isStairs, isWallBlock, parseState } from '../core/blockstate';
import type { ModelElement } from './model';

const COLORS: [RegExp, number][] = [
  [/cherry_leaves/, 0xf0a8c8],
  [/cherry/, 0xe3b1a8],
  [/leaves|moss|grass_block|hedge/, 0x5d8a3a],
  [/spruce/, 0x6e4f30],
  [/dark_oak/, 0x4a3221],
  [/birch/, 0xd8c88e],
  [/jungle/, 0xa67450],
  [/acacia/, 0xb5602f],
  [/mangrove/, 0x773430],
  [/bamboo/, 0xcfb95c],
  [/oak|planks|log|wood|door/, 0xa8864f],
  [/deepslate|blackstone|basalt/, 0x46464c],
  [/calcite|white|quartz|diorite|snow/, 0xe8e6e0],
  [/brick(?!s?_wall)|bricks|granite|terracotta|mud/, 0x9a5a48],
  [/sandstone|sand/, 0xdcd09c],
  [/prismarine/, 0x3a7a72],
  [/mossy/, 0x6d7d5a],
  [/glass|pane/, 0xcfe8f0],
  [/iron|bars|lantern/, 0x5a5a5a],
  [/gravel|andesite|cobble|stone|path/, 0x8a8a88],
  [/dirt|path|coarse|podzol/, 0x8b6a45],
  [/gold/, 0xf2d43a],
  [/water/, 0x3f76e4],
];

export function fallbackColor(name: string): number {
  const n = name.replace(/^.*:/, '');
  for (const [re, c] of COLORS) if (re.test(n)) return c;
  let h = 0;
  for (let i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0;
  return 0x404040 + (h & 0x7f7f7f);
}

export const FALLBACK_BLOCKS = [
  'stone', 'cobblestone', 'mossy_cobblestone', 'stone_bricks', 'mossy_stone_bricks', 'cracked_stone_bricks', 'andesite',
  'polished_andesite', 'diorite', 'granite', 'calcite', 'smooth_stone', 'bricks', 'deepslate_bricks', 'deepslate_tiles',
  'cobbled_deepslate', 'polished_deepslate', 'sandstone', 'smooth_sandstone', 'cut_sandstone', 'white_terracotta',
  'oak_planks', 'spruce_planks', 'dark_oak_planks', 'birch_planks', 'cherry_planks', 'bamboo_planks', 'oak_log',
  'spruce_log', 'dark_oak_log', 'birch_log', 'cherry_log', 'stripped_dark_oak_log', 'stripped_spruce_log',
  'oak_leaves', 'spruce_leaves', 'birch_leaves', 'cherry_leaves', 'glass', 'glass_pane', 'iron_bars', 'oak_fence',
  'spruce_fence', 'cobblestone_wall', 'oak_stairs', 'spruce_stairs', 'dark_oak_stairs', 'cobblestone_stairs',
  'stone_brick_stairs', 'deepslate_tile_stairs', 'brick_stairs', 'cherry_stairs', 'oak_slab', 'spruce_slab',
  'stone_brick_slab', 'deepslate_tile_slab', 'oak_door', 'spruce_door', 'lantern', 'gravel', 'dirt_path',
  'coarse_dirt', 'dirt', 'grass_block', 'moss_block', 'gold_block', 'white_wool', 'red_wool', 'blue_wool',
].map((n) => `minecraft:${n}`);

type El = ModelElement;
const T = '#all';
const box = (from: [number, number, number], to: [number, number, number], cull = false): El => ({
  from,
  to,
  faces: Object.fromEntries(
    (['north', 'south', 'east', 'west', 'up', 'down'] as const).map((d) => {
      const onEdge =
        (d === 'north' && from[2] === 0) || (d === 'south' && to[2] === 16) || (d === 'west' && from[0] === 0) ||
        (d === 'east' && to[0] === 16) || (d === 'down' && from[1] === 0) || (d === 'up' && to[1] === 16);
      return [d, { texture: T, ...(cull && onEdge ? { cullface: d } : {}) }];
    }),
  ),
});

const ARM: Record<string, (w: number, h0: number, h1: number) => El> = {
  north: (w, h0, h1) => box([8 - w, h0, 0], [8 + w, h1, 8 - w]),
  south: (w, h0, h1) => box([8 - w, h0, 8 + w], [8 + w, h1, 16]),
  west: (w, h0, h1) => box([0, h0, 8 - w], [8 - w, h1, 8 + w]),
  east: (w, h0, h1) => box([8 + w, h0, 8 - w], [16, h1, 8 + w]),
};

/** Approximate geometry for a state; rotation applied via the returned y. */
export function fallbackElements(state: string): { elements: El[]; y: number } {
  const p = parseState(state).props;
  const name = blockName(state);
  const yRot = ({ east: 0, south: 90, west: 180, north: 270 } as Record<string, number>)[p.facing ?? 'east'] ?? 0;
  if (isStairs(state)) {
    const top = p.half === 'top';
    // Stairs model faces east: full-height back on the east side.
    return {
      elements: top ? [box([0, 8, 0], [16, 16, 16], true), box([8, 0, 0], [16, 8, 16], true)] : [box([0, 0, 0], [16, 8, 16], true), box([8, 8, 0], [16, 16, 16], true)],
      y: yRot,
    };
  }
  if (isSlab(state)) {
    if (p.type === 'double') return { elements: [box([0, 0, 0], [16, 16, 16], true)], y: 0 };
    return { elements: [p.type === 'top' ? box([0, 8, 0], [16, 16, 16], true) : box([0, 0, 0], [16, 8, 16], true)], y: 0 };
  }
  if (isFence(state) || isWallBlock(state)) {
    const wall = isWallBlock(state);
    const els = [box(wall ? [4, 0, 4] : [6, 0, 6], wall ? [12, 16, 12] : [10, 16, 10])];
    for (const d of ['north', 'south', 'east', 'west']) {
      const v = p[d];
      if (v && v !== 'false' && v !== 'none') els.push(wall ? ARM[d](3, 0, v === 'tall' ? 16 : 14) : ARM[d](1, 6, 15));
    }
    return { elements: els, y: 0 };
  }
  if (isPane(state)) {
    const els = [box([7, 0, 7], [9, 16, 9])];
    for (const d of ['north', 'south', 'east', 'west']) if (p[d] === 'true') els.push(ARM[d](1, 0, 16));
    return { elements: els, y: 0 };
  }
  if (isDoor(state)) {
    // Door panel against the side opposite its facing.
    return { elements: [box([0, 0, 0], [3, 16, 16])], y: yRot };
  }
  if (/lantern|torch/.test(name)) return { elements: [box([5, 0, 5], [11, 8, 11])], y: 0 };
  if (/carpet|pressure_plate/.test(name)) return { elements: [box([0, 0, 0], [16, 1, 16], true)], y: 0 };
  if (name.endsWith('dirt_path')) return { elements: [box([0, 0, 0], [16, 15, 16], true)], y: 0 };
  return { elements: [box([0, 0, 0], [16, 16, 16], true)], y: 0 };
}
