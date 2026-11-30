// Right-click interactions in walk mode: opening and closing doors, trapdoors and fence gates.

import { blockName, parseState, withProps } from './blockstate';

/**
 * The block changes for using the block at (x, y, z), or null if it can't be used by hand.
 * Doors change both halves; iron doors and trapdoors need redstone, as in Minecraft.
 */
export function useBlock(get: (x: number, y: number, z: number) => string | undefined, x: number, y: number, z: number): [number, number, number, string][] | null {
  const st = get(x, y, z);
  if (!st) return null;
  const n = blockName(st);
  if (n === 'minecraft:iron_door' || n === 'minecraft:iron_trapdoor') return null;
  const isDoor = n.endsWith('_door');
  if (!isDoor && !n.endsWith('_trapdoor') && !n.endsWith('_fence_gate')) return null;
  const p = parseState(st).props;
  const open = p.open === 'true' ? 'false' : 'true';
  const out: [number, number, number, string][] = [[x, y, z, withProps(st, { open })]];
  if (isDoor) {
    const oy = p.half === 'upper' ? y - 1 : y + 1;
    const other = get(x, oy, z);
    if (other && blockName(other) === n) out.push([x, oy, z, withProps(other, { open })]);
  }
  return out;
}
