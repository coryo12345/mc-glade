// Shared decoration helpers: weathering (mossy/cracked blocks, hanging vines), flowers and
// ground cover. Everything is deterministic per position and shape seed.

import { blockName, DIR_VEC, type Dir, HORIZONTAL, OPPOSITE, parseState, formatState, withProps } from '../core/blockstate';
import { heuristicIsSolid } from '../core/postprocess';
import { hash3, rand3, valueNoise2 } from '../core/rng';
import { packKey, registry, unpackKey } from '../core/voxels';
import type { GenContext } from './context';

const mc = (n: string) => `minecraft:${n}`;

/** Aged variants of common building blocks (all exist in vanilla 1.17+). */
const WEATHERED: Record<string, string[]> = {
  stone_bricks: ['mossy_stone_bricks', 'cracked_stone_bricks'],
  stone_brick_stairs: ['mossy_stone_brick_stairs'],
  stone_brick_slab: ['mossy_stone_brick_slab'],
  stone_brick_wall: ['mossy_stone_brick_wall'],
  cobblestone: ['mossy_cobblestone'],
  cobblestone_stairs: ['mossy_cobblestone_stairs'],
  cobblestone_slab: ['mossy_cobblestone_slab'],
  cobblestone_wall: ['mossy_cobblestone_wall'],
  deepslate_bricks: ['cracked_deepslate_bricks'],
  deepslate_tiles: ['cracked_deepslate_tiles'],
  polished_blackstone_bricks: ['cracked_polished_blackstone_bricks'],
  nether_bricks: ['cracked_nether_bricks'],
};

export const FLOWERS = [
  'poppy', 'dandelion', 'cornflower', 'azure_bluet', 'oxeye_daisy', 'allium', 'red_tulip', 'orange_tulip',
  'white_tulip', 'pink_tulip', 'lily_of_the_valley',
].map(mc);
export const TALL_FLOWERS = ['rose_bush', 'lilac', 'peony'].map(mc);
export const POTTED = [
  'potted_red_tulip', 'potted_poppy', 'potted_cornflower', 'potted_azure_bluet', 'potted_dandelion', 'potted_fern',
  'potted_flowering_azalea_bush', 'potted_azalea_bush', 'potted_allium', 'potted_oxeye_daisy',
].map(mc);

const isSupportBlock = (state: string) => {
  const n = blockName(state);
  return heuristicIsSolid(state) && !/glass|leaves|slab|stairs/.test(n);
};

/**
 * Age a shape's blocks: swap some for mossy/cracked variants in noisy patches, and hang vine
 * curtains from the tops of exposed walls. `level` is 0–3.
 */
export function applyWeathering(g: GenContext, level: number, minY: number): void {
  const lv = Math.max(0, Math.min(3, Math.round(level || 0)));
  if (!lv) return;
  const seed = g.seed;
  const out = g.out;

  // 1. Mossy / cracked patches.
  const swaps: [number, number][] = [];
  for (const [k, id] of out.hard) {
    if (!id) continue;
    const st = registry.state(id);
    const variants = WEATHERED[blockName(st).replace('minecraft:', '')];
    if (!variants) continue;
    const [x, y, z] = unpackKey(k);
    const patch = 0.65 * valueNoise2(x + y * 7.3, z - y * 3.1, 3, seed) + 0.35 * rand3(x, y, z, seed + 5);
    // Moss creeps up from the ground: lower blocks weather more.
    const lowBoost = Math.max(0, 0.15 - (y - minY) * 0.03);
    if (patch > 0.2 * lv + lowBoost) continue;
    const st2 = parseState(st);
    st2.name = mc(variants[hash3(x, y, z, seed) % variants.length]);
    swaps.push([k, registry.id(formatState(st2))]);
  }
  for (const [k, id] of swaps) out.hard.set(k, id);

  // 2. Vines on exposed faces of solid blocks, hanging from the top of each wall column.
  type Face = { x: number; y: number; z: number; d: Dir };
  const faces: Face[] = [];
  const tops = new Map<string, number>();
  for (const [k, id] of out.hard) {
    if (!id || !isSupportBlock(registry.state(id))) continue;
    const [x, y, z] = unpackKey(k);
    if (y < minY) continue;
    for (const d of HORIZONTAL) {
      const v = DIR_VEC[d];
      if (!g.isFree(x + v[0], y, z + v[2])) continue;
      faces.push({ x, y, z, d });
      const ck = `${x},${z},${d}`;
      tops.set(ck, Math.max(tops.get(ck) ?? -Infinity, y));
    }
  }
  const vines = new Map<number, Record<string, string>>();
  for (const f of faces) {
    const di = HORIZONTAL.indexOf(f.d);
    const cluster = valueNoise2(f.x * 1.0 + di * 31, f.z, 2.5, seed + 77);
    if (cluster > 0.12 + lv * 0.09) continue;
    const top = tops.get(`${f.x},${f.z},${f.d}`)!;
    const len = 1 + Math.floor(rand3(f.x, di, f.z, seed + 9) * (1 + lv * 2.5));
    if (f.y <= top - len) continue;
    const v = DIR_VEC[f.d];
    const k = packKey(f.x + v[0], f.y, f.z + v[2]);
    const props = vines.get(k) ?? { north: 'false', south: 'false', east: 'false', west: 'false', up: 'false' };
    props[OPPOSITE[f.d]] = 'true';
    vines.set(k, props);
  }
  for (const [k, props] of vines) out.soft.set(k, registry.id(withProps(mc('vine'), props)));
}

/** A random flower, chosen per position. */
export function flowerAt(x: number, z: number, seed: number, palette = FLOWERS): string {
  return palette[hash3(x, 0, z, seed) % palette.length];
}

/** Two-block-tall plant (tall grass, rose bush…) as soft blocks. */
export function softDouble(g: GenContext, name: string, x: number, y: number, z: number): void {
  if (!g.isFree(x, y, z) || !g.isFree(x, y + 1, z)) return;
  g.soft(x, y, z, withProps(name, { half: 'lower' }));
  g.soft(x, y + 1, z, withProps(name, { half: 'upper' }));
}

/**
 * Natural ground cover for one cell: mostly grass, some ferns and flowers. `flowerBias`
 * (0–1) raises the share of flowers.
 */
export function groundCover(g: GenContext, x: number, y: number, z: number, flowerBias = 0.25): void {
  if (!g.isFree(x, y, z)) return;
  const seed = g.seed;
  const r = rand3(x, y, z, seed + 31);
  const patch = valueNoise2(x, z, 3.5, seed + 3);
  if (patch > 1 - flowerBias && r < 0.75) g.soft(x, y, z, flowerAt(Math.floor(x / 3), Math.floor(z / 3), seed + Math.floor(patch * 4)));
  else if (r < 0.08) softDouble(g, mc('tall_grass'), x, y, z);
  else if (r < 0.14) g.soft(x, y, z, mc('fern'));
  else if (r < 0.7) g.soft(x, y, z, mc('short_grass'));
}

/** Leaves that never decay; other blocks used as foliage (hyphae, wart blocks) pass through. */
export function leafState(s: string): string {
  return /_leaves$/.test(blockName(s)) ? withProps(s, { persistent: 'true', waterlogged: 'false' }) : s;
}

/** Small leafy bush (persistent leaves) of 1–2 blocks. */
export function bush(g: GenContext, x: number, y: number, z: number, leaves: string): void {
  const leaf = leafState(leaves);
  if (g.isFree(x, y, z)) g.soft(x, y, z, leaf);
  if (rand3(x, y, z, g.seed + 41) < 0.35 && g.isFree(x, y + 1, z)) g.soft(x, y + 1, z, leaf);
}

/** Matching trapdoor for a door block (all wooden and iron doors have one). */
export function trapdoorFor(door: string): string {
  const n = blockName(door);
  return n.endsWith('_door') ? n.replace(/_door$/, '_trapdoor') : mc('spruce_trapdoor');
}

/** A light-role block made to hang from a ceiling, when it can. */
export function hanging(light: string): string {
  return /lantern/.test(blockName(light)) ? withProps(light, { hanging: 'true', waterlogged: 'false' }) : light;
}

export function standing(light: string): string {
  return /lantern/.test(blockName(light)) ? withProps(light, { hanging: 'false', waterlogged: 'false' }) : light;
}

export const WOOL_COLORS = ['red', 'blue', 'yellow', 'white', 'light_blue', 'orange', 'purple', 'lime'].map((c) => mc(`${c}_wool`));
