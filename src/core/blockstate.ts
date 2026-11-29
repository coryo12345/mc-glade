// Block state strings in Minecraft's canonical form: "minecraft:oak_stairs[facing=north,half=bottom]".

export interface BlockState {
  name: string;
  props: Record<string, string>;
}

export const AIR = 'minecraft:air';

export function normalizeName(name: string): string {
  return name.includes(':') ? name : `minecraft:${name}`;
}

export function parseState(s: string): BlockState {
  const open = s.indexOf('[');
  if (open === -1) return { name: normalizeName(s.trim()), props: {} };
  const name = normalizeName(s.slice(0, open).trim());
  const body = s.slice(open + 1, s.lastIndexOf(']'));
  const props: Record<string, string> = {};
  for (const part of body.split(',')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    props[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  return { name, props };
}

export function formatState(state: BlockState): string {
  const keys = Object.keys(state.props).sort();
  if (keys.length === 0) return state.name;
  return `${state.name}[${keys.map((k) => `${k}=${state.props[k]}`).join(',')}]`;
}

/** Canonicalize (sorted props, namespaced). */
export function canonical(s: string): string {
  return formatState(parseState(s));
}

/** Return a copy of the state string with some properties overridden. */
export function withProps(s: string, props: Record<string, string | undefined>): string {
  const st = parseState(s);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined) delete st.props[k];
    else st.props[k] = v;
  }
  return formatState(st);
}

export function blockName(s: string): string {
  const i = s.indexOf('[');
  return normalizeName(i === -1 ? s : s.slice(0, i));
}

export function shortName(s: string): string {
  return blockName(s).replace(/^minecraft:/, '');
}

export function isAir(s: string | undefined): boolean {
  if (!s) return true;
  const n = blockName(s);
  return n === AIR || n === 'minecraft:cave_air' || n === 'minecraft:void_air';
}

export type Dir = 'north' | 'south' | 'east' | 'west' | 'up' | 'down';
export const HORIZONTAL: Dir[] = ['north', 'east', 'south', 'west'];

export const DIR_VEC: Record<Dir, [number, number, number]> = {
  north: [0, 0, -1],
  south: [0, 0, 1],
  east: [1, 0, 0],
  west: [-1, 0, 0],
  up: [0, 1, 0],
  down: [0, -1, 0],
};

export const OPPOSITE: Record<Dir, Dir> = {
  north: 'south',
  south: 'north',
  east: 'west',
  west: 'east',
  up: 'down',
  down: 'up',
};

export function clockwise(d: Dir): Dir {
  return ({ north: 'east', east: 'south', south: 'west', west: 'north' } as Record<string, Dir>)[d] ?? d;
}

export function counterClockwise(d: Dir): Dir {
  return ({ north: 'west', west: 'south', south: 'east', east: 'north' } as Record<string, Dir>)[d] ?? d;
}

export function axisOf(d: Dir): 'x' | 'y' | 'z' {
  return d === 'east' || d === 'west' ? 'x' : d === 'up' || d === 'down' ? 'y' : 'z';
}

/** Horizontal direction closest to a vector (dx, dz). */
export function dirFromVector(dx: number, dz: number): Dir {
  if (Math.abs(dx) >= Math.abs(dz)) return dx >= 0 ? 'east' : 'west';
  return dz >= 0 ? 'south' : 'north';
}

// Block family helpers (by name). Used by post-processing and generators.
export const isStairs = (s: string) => blockName(s).endsWith('_stairs');
export const isSlab = (s: string) => blockName(s).endsWith('_slab');
export const isFence = (s: string) => blockName(s).endsWith('_fence');
export const isFenceGate = (s: string) => blockName(s).endsWith('_fence_gate');
export const isWallBlock = (s: string) => /_wall$/.test(blockName(s)) && !blockName(s).endsWith('_sign_wall');
export const isPane = (s: string) => {
  const n = blockName(s);
  return n.endsWith('_pane') || n === 'minecraft:iron_bars' || n.endsWith('_bars');
};
export const isLeaves = (s: string) => blockName(s).endsWith('_leaves');
export const isDoor = (s: string) => blockName(s).endsWith('_door') && !blockName(s).endsWith('trapdoor');
