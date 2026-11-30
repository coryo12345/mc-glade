// Block collision shapes, following Minecraft's (Java Edition) VoxelShapes closely enough to
// walk around a build: slabs, stairs (all shapes), fences/walls 1.5 tall, doors and trapdoors
// by facing/open/hinge, thin panes, carpets, paths and so on. Plants, torches, signs, water and
// other decorations have no collision.

import { blockName, counterClockwise, type Dir, DIR_VEC, parseState } from './blockstate';

/** A box in block-local coordinates: [x0, y0, z0, x1, y1, z1], usually within 0..1 (fences reach 1.5). */
export type Box = [number, number, number, number, number, number];

const FULL: Box[] = [[0, 0, 0, 1, 1, 1]];
const NONE: Box[] = [];
const px = (v: number) => v / 16;
/** Minecraft's Block.box(), in pixels. */
const b = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Box => [px(x0), px(y0), px(z0), px(x1), px(y1), px(z1)];

/** A 3-pixel plate against one side, named like Minecraft's door/trapdoor shapes. */
function plate(d: string, y0 = 0, y1 = 16): Box {
  switch (d) {
    case 'south':
      return b(0, y0, 0, 16, y1, 3);
    case 'north':
      return b(0, y0, 13, 16, y1, 16);
    case 'west':
      return b(13, y0, 0, 16, y1, 16);
    default:
      return b(0, y0, 0, 3, y1, 16);
  }
}

const NO_COLLISION = new RegExp(
  [
    'air$', 'water$', 'lava$', 'bubble_column', 'light$', 'structure_void', 'fire$', 'torch$', 'button$', 'lever$', 'sign$', 'banner$',
    'rail$', 'pressure_plate$', 'redstone_wire', 'tripwire', 'vine$', 'vines$', 'vines_plant$', 'lichen$', 'sculk_vein', 'cobweb',
    'sapling$', 'propagule', 'flower$', 'tulip$', 'orchid$', 'allium$', 'azure_bluet', 'oxeye_daisy', 'cornflower', 'lily_of_the_valley',
    'dandelion', 'poppy', 'rose_bush', 'lilac', 'peony', 'sunflower', 'pitcher_plant', 'pitcher_crop', 'torchflower', 'eyeblossom$',
    'short_grass', 'tall_grass', '^minecraft:grass$', 'fern$', 'dead_bush', 'bush$', 'dry_grass', 'seagrass', 'kelp$', 'kelp_plant$', 'sugar_cane',
    'wheat$', 'carrots$', 'potatoes$', 'beetroots$', 'melon_stem', 'pumpkin_stem', 'sweet_berry_bush', 'nether_wart$', 'cave_vines',
    '(?<!mangrove)_roots$', 'hanging_roots', 'sprouts$', 'fungus$', '_mushroom$', 'coral$', 'coral_fan$', 'coral_wall_fan$', 'spore_blossom', 'petals$', 'leaf_litter',
    'wildflowers', 'small_dripleaf', 'hanging_roots', 'frogspawn', 'candle$', 'sea_pickle', 'turtle_egg', 'pointed_dripstone',
    'powder_snow$', 'nether_portal', 'end_portal$', 'end_gateway', 'moving_piston', 'big_dripleaf_stem', 'resin_clump', 'cactus_flower',
  ].join('|'),
);

/** Blocks you climb by walking into them or holding jump. */
export function isClimbable(state: string): boolean {
  return /(ladder|vine|vines|vines_plant|scaffolding)$/.test(blockName(state)) && !blockName(state).endsWith('glow_lichen');
}

/** Blocks you swim in. */
export function isLiquid(state: string): boolean {
  const n = blockName(state);
  return n === 'minecraft:water' || n === 'minecraft:lava' || n === 'minecraft:bubble_column' || /waterlogged=true/.test(state) || n.endsWith('kelp') || n.endsWith('seagrass');
}

/** Connection arms for fences, walls and panes: [x0, z0, x1, z1] in pixels for the given half-width. */
function arms(p: Record<string, string>, lo: number, hi: number, y1: number, connected: (v: string | undefined) => boolean): Box[] {
  const out: Box[] = [];
  if (connected(p.north)) out.push(b(lo, 0, 0, hi, y1, lo));
  if (connected(p.south)) out.push(b(lo, 0, hi, hi, y1, 16));
  if (connected(p.west)) out.push(b(0, 0, lo, lo, y1, hi));
  if (connected(p.east)) out.push(b(hi, 0, lo, 16, y1, hi));
  return out;
}

function stairBoxes(p: Record<string, string>): Box[] {
  const top = p.half === 'top';
  const out: Box[] = [top ? [0, 0.5, 0, 1, 1, 1] : [0, 0, 0, 1, 0.5, 1]];
  const facing = (p.facing ?? 'north') as Dir;
  const f = DIR_VEC[facing];
  const l = DIR_VEC[counterClockwise(facing)];
  const shape = p.shape ?? 'straight';
  const [y0, y1] = top ? [0, 0.5] : [0.5, 1];
  for (const sx of [0, 1]) {
    for (const sz of [0, 1]) {
      const cx = sx - 0.5;
      const cz = sz - 0.5;
      const front = cx * f[0] + cz * f[2] > 0;
      const left = cx * l[0] + cz * l[2] > 0;
      const keep =
        shape === 'outer_left' ? front && left
        : shape === 'outer_right' ? front && !left
        : shape === 'inner_left' ? front || left
        : shape === 'inner_right' ? front || !left
        : front;
      if (keep) out.push([sx * 0.5, y0, sz * 0.5, sx * 0.5 + 0.5, y1, sz * 0.5 + 0.5]);
    }
  }
  return out;
}

/**
 * Collision boxes for a block state. `fallback` is asked for blocks without a rule here (it can
 * return the block's model bounds); without one, unknown blocks are full cubes.
 */
export function collisionBoxes(state: string, fallback?: (state: string) => Box[] | null): Box[] {
  const n = blockName(state);
  const p = parseState(state).props;
  const s = n.slice(n.indexOf(':') + 1);
  if (n.endsWith('_slab')) return p.type === 'double' ? FULL : p.type === 'top' ? [[0, 0.5, 0, 1, 1, 1]] : [[0, 0, 0, 1, 0.5, 1]];
  if (n.endsWith('_stairs')) return stairBoxes(p);
  if (n.endsWith('_fence_gate')) {
    if (p.open === 'true') return NONE;
    return p.facing === 'east' || p.facing === 'west' ? [b(6, 0, 0, 10, 24, 16)] : [b(0, 0, 6, 16, 24, 10)];
  }
  if (n.endsWith('_fence')) return [b(6, 0, 6, 10, 24, 10), ...arms(p, 6, 10, 24, (v) => v === 'true')];
  if (/_wall$/.test(n) && !/(sign|banner|torch|fan|head|skull|hanging_sign)$/.test(s.replace(/_wall$/, ''))) {
    return [b(4, 0, 4, 12, 24, 12), ...arms(p, 5, 11, 24, (v) => !!v && v !== 'none' && v !== 'false')];
  }
  if (n.endsWith('_pane') || n === 'minecraft:iron_bars' || n.endsWith('_bars')) return [b(7, 0, 7, 9, 16, 9), ...arms(p, 7, 9, 16, (v) => v === 'true')];
  if (n.endsWith('_door')) {
    const d = p.facing ?? 'north';
    if (p.open !== 'true') return [plate(d)];
    const right = p.hinge === 'right';
    const open: Record<string, [string, string]> = { east: ['north', 'south'], south: ['east', 'west'], west: ['south', 'north'], north: ['west', 'east'] };
    return [plate(open[d]?.[right ? 0 : 1] ?? 'north')];
  }
  if (n.endsWith('_trapdoor')) {
    if (p.open === 'true') return [plate(p.facing ?? 'north')];
    return p.half === 'top' ? [b(0, 13, 0, 16, 16, 16)] : [b(0, 0, 0, 16, 3, 16)];
  }
  if (n === 'minecraft:ladder') return [plate(p.facing ?? 'north')];
  if (n.endsWith('_carpet')) return [b(0, 0, 0, 16, 1, 16)];
  if (n === 'minecraft:snow') {
    const layers = Number(p.layers ?? 1);
    return layers <= 1 ? NONE : [[0, 0, 0, 1, ((layers - 1) * 2) / 16, 1]];
  }
  if (n === 'minecraft:farmland' || n === 'minecraft:dirt_path') return [b(0, 0, 0, 16, 15, 16)];
  if (n === 'minecraft:soul_sand' || n === 'minecraft:mud') return [b(0, 0, 0, 16, 14, 16)];
  if (n === 'minecraft:honey_block') return [b(1, 0, 1, 15, 15, 15)];
  if (n.endsWith('_bed')) return [b(0, 0, 0, 16, 9, 16)];
  if (n.endsWith('chest')) return [b(1, 0, 1, 15, 14, 15)];
  if (n.endsWith('cake')) return [b(1, 0, 1, 15, 8, 15)];
  if (n.endsWith('campfire')) return [b(0, 0, 0, 16, 7, 16)];
  if (n.endsWith('lantern') && n !== 'minecraft:sea_lantern' && n !== 'minecraft:jack_o_lantern') return p.hanging === 'true' ? [b(5, 1, 5, 11, 9, 11)] : [b(5, 0, 5, 11, 7, 11)];
  if (n === 'minecraft:flower_pot' || n.startsWith('minecraft:potted_')) return [b(5, 0, 5, 11, 6, 11)];
  if (n === 'minecraft:lily_pad') return [b(1, 0, 1, 15, 1.5, 15)];
  if (n === 'minecraft:enchanting_table') return [b(0, 0, 0, 16, 12, 16)];
  if (n === 'minecraft:daylight_detector') return [b(0, 0, 0, 16, 6, 16)];
  if (n === 'minecraft:stonecutter') return [b(0, 0, 0, 16, 9, 16)];
  if (n === 'minecraft:cactus') return [b(1, 0, 1, 15, 16, 15)];
  if ((n.endsWith('_head') && n !== 'minecraft:piston_head') || n.endsWith('_skull')) return [b(4, 0, 4, 12, 8, 12)];
  if (n.endsWith('chain')) {
    const a = p.axis ?? 'y';
    return [a === 'x' ? b(0, 6.5, 6.5, 16, 9.5, 9.5) : a === 'z' ? b(6.5, 6.5, 0, 9.5, 9.5, 16) : b(6.5, 0, 6.5, 9.5, 16, 9.5)];
  }
  if (n.endsWith('lightning_rod') || n === 'minecraft:end_rod') {
    const f = p.facing ?? 'up';
    return [f === 'east' || f === 'west' ? b(0, 6, 6, 16, 10, 10) : f === 'north' || f === 'south' ? b(6, 6, 0, 10, 10, 16) : b(6, 0, 6, 10, 16, 10)];
  }
  if (n === 'minecraft:bamboo') return [b(6.5, 0, 6.5, 9.5, 16, 9.5)];
  if (NO_COLLISION.test(n)) return NONE;
  return fallback?.(state) ?? FULL;
}

/** Bounds of a list of model quads (block-local corners), as a single box; null if empty or degenerate. */
export function boundsOfQuads(quads: { pos: number[] }[]): Box[] | null {
  if (!quads.length) return null;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const q of quads) {
    for (let i = 0; i < q.pos.length; i += 3) {
      for (let a = 0; a < 3; a++) {
        lo[a] = Math.min(lo[a], q.pos[i + a]);
        hi[a] = Math.max(hi[a], q.pos[i + a]);
      }
    }
  }
  const c = (v: number) => Math.max(0, Math.min(1, v));
  const box: Box = [c(lo[0]), c(lo[1]), c(lo[2]), c(hi[0]), c(hi[1]), c(hi[2])];
  // Flat or crossed-plane models (plants) have no real volume.
  if (box[3] - box[0] < 0.05 || box[4] - box[1] < 0.05 || box[5] - box[2] < 0.05) return null;
  return [box];
}
