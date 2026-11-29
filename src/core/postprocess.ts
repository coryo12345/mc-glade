import {
  blockName,
  counterClockwise,
  DIR_VEC,
  type Dir,
  HORIZONTAL,
  isDoor,
  isFence,
  isFenceGate,
  isLeaves,
  isPane,
  isStairs,
  isWallBlock,
  OPPOSITE,
  parseState,
  formatState,
  axisOf,
} from './blockstate';
import { packKey, registry, unpackKey, VoxelWorld } from './voxels';

// Neighbour-dependent block state fix-ups that Minecraft performs on placement:
// stair corner shapes, fence / wall / pane connections.

const NON_SOLID_SUFFIX = [
  '_stairs', '_slab', '_fence', '_fence_gate', '_wall', '_pane', '_bars', '_door', '_trapdoor', '_leaves',
  '_button', '_pressure_plate', '_sign', '_carpet', '_torch', 'lantern', '_sapling', '_rail', 'chain', '_candle',
  'ladder', 'vine', 'vines', 'short_grass', 'tall_grass', 'fern', '_flower', 'poppy', 'dandelion', 'torchflower',
  '_tulip', 'allium', 'azure_bluet', 'oxeye_daisy', 'cornflower', 'lily_of_the_valley', 'rose_bush', 'peony',
  'lilac', 'sunflower', 'pitcher_plant', '_head', '_skull', '_banner', '_bed', 'flower_pot', 'potted_', 'scaffolding',
  'campfire', 'chest', 'lectern', 'anvil', 'cauldron', 'hopper', 'bell', 'end_rod', 'lightning_rod', 'snow',
  'water', 'lava', 'cobweb', 'bush', 'petals', 'dirt_path', 'farmland', 'cake', 'brewing_stand', 'enchanting_table',
  'grindstone', 'stonecutter', 'composter',
];

export function heuristicIsSolid(state: string): boolean {
  const n = blockName(state).replace(/^minecraft:/, '');
  if (n === 'air' || n === 'cave_air' || n === 'void_air') return false;
  if (n.includes('glass') && !n.endsWith('_pane')) return true;
  return !NON_SOLID_SUFFIX.some((s) => n.endsWith(s) || (s.endsWith('_') && n.startsWith(s)));
}

export interface PostProcessOptions {
  /** Whether a block presents a full, sturdy face (fences/walls/panes connect to it). */
  isSolid?: (state: string) => boolean;
  /** Restrict processing to these packed keys (and their neighbours). Default: all blocks. */
  only?: Iterable<number>;
}

function neighbor(world: VoxelWorld, x: number, y: number, z: number, d: Dir): string | undefined {
  const v = DIR_VEC[d];
  return world.get(x + v[0], y + v[1], z + v[2]);
}

export function stairShape(world: VoxelWorld, x: number, y: number, z: number, state: string): string {
  const st = parseState(state);
  const facing = (st.props.facing ?? 'north') as Dir;
  const half = st.props.half ?? 'bottom';
  const props = (s: string | undefined) => (s && isStairs(s) ? parseState(s).props : null);
  const canTakeShape = (dir: Dir) => {
    const p = props(neighbor(world, x, y, z, dir));
    return !p || (p.facing ?? 'north') !== facing || (p.half ?? 'bottom') !== half;
  };
  const behind = props(neighbor(world, x, y, z, facing));
  if (behind && (behind.half ?? 'bottom') === half) {
    const d1 = (behind.facing ?? 'north') as Dir;
    if (axisOf(d1) !== axisOf(facing) && canTakeShape(OPPOSITE[d1])) {
      return d1 === counterClockwise(facing) ? 'outer_left' : 'outer_right';
    }
  }
  const front = props(neighbor(world, x, y, z, OPPOSITE[facing]));
  if (front && (front.half ?? 'bottom') === half) {
    const d2 = (front.facing ?? 'north') as Dir;
    if (axisOf(d2) !== axisOf(facing) && canTakeShape(d2)) {
      return d2 === counterClockwise(facing) ? 'inner_left' : 'inner_right';
    }
  }
  return 'straight';
}


export function postProcess(world: VoxelWorld, opts: PostProcessOptions = {}): void {
  const isSolid = opts.isSolid ?? heuristicIsSolid;
  const updates: [number, string][] = [];

  let keys: Iterable<number> = world.blocks.keys();
  if (opts.only) {
    const set = new Set<number>();
    for (const k of opts.only) {
      const [x, y, z] = unpackKey(k);
      set.add(k);
      for (const d of HORIZONTAL) {
        const v = DIR_VEC[d];
        set.add(packKey(x + v[0], y, z + v[2]));
      }
      set.add(packKey(x, y + 1, z));
      set.add(packKey(x, y - 1, z));
    }
    keys = set;
  }

  for (const k of keys) {
    const id = world.blocks.get(k);
    if (id === undefined) continue;
    const state = registry.state(id);
    const [x, y, z] = unpackKey(k);
    let next: string | null = null;

    if (isStairs(state)) {
      const st = parseState(state);
      st.props.facing ??= 'north';
      st.props.half ??= 'bottom';
      st.props.shape = stairShape(world, x, y, z, state);
      next = formatState(st);
    } else if (isFence(state)) {
      const st = parseState(state);
      for (const d of HORIZONTAL) {
        const n = neighbor(world, x, y, z, d);
        const connects =
          !!n &&
          (isFence(n) ||
            (isFenceGate(n) && axisOf((parseState(n).props.facing ?? 'north') as Dir) !== axisOf(d)) ||
            (isSolid(n) && !isLeaves(n)));
        st.props[d] = String(connects);
      }
      next = formatState(st);
    } else if (isPane(state)) {
      const st = parseState(state);
      for (const d of HORIZONTAL) {
        const n = neighbor(world, x, y, z, d);
        st.props[d] = String(!!n && (isPane(n) || isWallBlock(n) || (isSolid(n) && !isLeaves(n))));
      }
      next = formatState(st);
    } else if (isWallBlock(state)) {
      const st = parseState(state);
      const above = world.get(x, y + 1, z);
      const tallAbove = !!above && isSolid(above);
      const conn: Record<string, boolean> = {};
      for (const d of HORIZONTAL) {
        const n = neighbor(world, x, y, z, d);
        conn[d] =
          !!n &&
          (isWallBlock(n) ||
            isPane(n) ||
            (isFenceGate(n) && axisOf((parseState(n).props.facing ?? 'north') as Dir) !== axisOf(d)) ||
            (isSolid(n) && !isLeaves(n)));
        st.props[d] = conn[d] ? (tallAbove ? 'tall' : 'low') : 'none';
      }
      const straightNS = conn.north && conn.south && !conn.east && !conn.west;
      const straightEW = conn.east && conn.west && !conn.north && !conn.south;
      const aboveWallPost = !!above && isWallBlock(above) && parseState(above).props.up === 'true';
      st.props.up = String(!(straightNS || straightEW) || aboveWallPost || (!!above && !tallAbove && !isWallBlock(above) && !isAirLike(above)));
      next = formatState(st);
    } else if (isDoor(state)) {
      // Keep door halves consistent: copy facing/hinge from the lower half.
      const st = parseState(state);
      if (st.props.half === 'upper') {
        const below = world.get(x, y - 1, z);
        if (below && isDoor(below)) {
          const bp = parseState(below).props;
          if (bp.facing) st.props.facing = bp.facing;
          if (bp.hinge) st.props.hinge = bp.hinge;
          next = formatState(st);
        }
      }
    }
    if (next !== null && next !== state) updates.push([k, next]);
  }
  for (const [k, s] of updates) world.blocks.set(k, registry.id(s));
}

function isAirLike(s: string): boolean {
  const n = blockName(s);
  return n.endsWith(':air');
}
