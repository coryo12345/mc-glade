// What a building leaves free inside: which cells are walls, which are room air, and the floor
// levels you can stand on. Worked out from the built world itself (after buildings are merged,
// attached features opened up, and the interiors of buildings before this one placed), so
// jettied floors, attics, bay windows, lean-tos, turrets and joined buildings all come out right.

import { blockName } from '../../core/blockstate';
import { packKey, registry, unpackKey } from '../../core/voxels';

/** "x,z" key for a column. */
export const ck = (x: number, z: number) => `${x},${z}`;
export const unck = (k: string): [number, number] => {
  const i = k.indexOf(',');
  return [Number(k.slice(0, i)), Number(k.slice(i + 1))];
};

export interface Level {
  index: number;
  /** Height you stand at (the floor block is at y - 1). */
  y: number;
  /** Columns you can stand in ("x,z"). */
  cells: Set<string>;
  /** Free blocks above the floor, per column. */
  head: Map<string, number>;
  /** Most common headroom. */
  height: number;
  name: string;
}

export class Space {
  /** Blocks around the building (a copy: later changes to the world don't show up here). */
  private solid = new Map<number, number>();

  /**
   * @param blocks the world's blocks
   * @param interior the cells inside this building (rooms, attic space, attached features) that
   *   belong to it and no other building
   */
  constructor(
    blocks: Map<number, number>,
    private interior: Set<number>,
  ) {
    let x0 = Infinity;
    let y0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let z1 = -Infinity;
    for (const k of interior) {
      const [x, y, z] = unpackKey(k);
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      z0 = Math.min(z0, z);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
      z1 = Math.max(z1, z);
    }
    for (let x = x0 - 2; x <= x1 + 2; x++) {
      for (let z = z0 - 2; z <= z1 + 2; z++) {
        for (let y = y0 - 2; y <= y1 + 2; y++) {
          const k = packKey(x, y, z);
          const id = blocks.get(k);
          if (id) this.solid.set(k, id);
        }
      }
    }
  }

  id(x: number, y: number, z: number): number {
    return this.solid.get(packKey(x, y, z)) ?? 0;
  }

  state(x: number, y: number, z: number): string | undefined {
    const id = this.id(x, y, z);
    return id ? registry.state(id) : undefined;
  }

  isSolid(x: number, y: number, z: number): boolean {
    return this.solid.has(packKey(x, y, z));
  }

  /** Free air inside the building. */
  isRoom(x: number, y: number, z: number): boolean {
    const k = packKey(x, y, z);
    return this.interior.has(k) && !this.solid.has(k);
  }

  /** A way through: a door or gate, or empty space that isn't this building's (outdoors, or a room of a joined building). */
  isOpening(x: number, y: number, z: number): boolean {
    const k = packKey(x, y, z);
    const id = this.solid.get(k);
    if (id) return /_door\[|_fence_gate\[/.test(registry.state(id)) && !/trapdoor/.test(registry.state(id));
    return !this.interior.has(k);
  }

  /** A door or gate block here. */
  isDoor(x: number, y: number, z: number): boolean {
    const id = this.solid.get(packKey(x, y, z));
    return !!id && /_door\[|_fence_gate\[/.test(registry.state(id)) && !/trapdoor/.test(registry.state(id));
  }

  /** A sturdy wall block (not glass, door or roof edge). */
  isWall(x: number, y: number, z: number): boolean {
    const s = this.state(x, y, z);
    if (!s || this.isOpening(x, y, z)) return false;
    return !/glass|_pane|_bars|_door$|trapdoor|_stairs$|_slab$|fence|lantern|torch/.test(blockName(s));
  }

  interiorKeys(): Iterable<number> {
    return this.interior;
  }
}

/** Floor levels inside a building, from the ground up. */
export function findLevels(space: Space, opts: { kind: 'house' | 'tower'; floors: number }): Level[] {
  const byY = new Map<number, Set<string>>();
  for (const k of space.interiorKeys()) {
    const [x, y, z] = unpackKey(k);
    if (!space.isRoom(x, y, z) || !space.isSolid(x, y - 1, z) || !space.isRoom(x, y + 1, z)) continue;
    let s = byY.get(y);
    if (!s) byY.set(y, (s = new Set()));
    s.add(ck(x, z));
  }
  const max = Math.max(0, ...[...byY.values()].map((s) => s.size));
  const ys = [...byY.keys()].filter((y) => byY.get(y)!.size >= Math.max(3, max * 0.25)).sort((a, b) => a - b);
  const levels: Level[] = [];
  for (const y of ys) {
    const cells = byY.get(y)!;
    const head = new Map<string, number>();
    const counts = new Map<number, number>();
    for (const c of cells) {
      const [x, z] = unck(c);
      let h = 0;
      while (h < 24 && space.isRoom(x, y + h, z)) h++;
      head.set(c, h);
      counts.set(h, (counts.get(h) ?? 0) + 1);
    }
    const height = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 2;
    levels.push({ index: levels.length, y, cells, head, height, name: '' });
  }
  for (const l of levels) {
    const i = l.index;
    if (opts.kind === 'house' && i >= opts.floors) l.name = 'Attic';
    else if (i === 0) l.name = 'Ground floor';
    else if (opts.kind === 'tower' && i === levels.length - 1 && levels.length > 2) l.name = 'Top floor';
    else l.name = `Floor ${i + 1}`;
  }
  return levels;
}
