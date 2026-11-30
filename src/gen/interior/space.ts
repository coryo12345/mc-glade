// What a building's shell leaves free inside: which cells are walls, which are room air, and the
// floor levels you can stand on. Worked out from the generated blocks themselves, so jettied
// floors, attics under the roof and round tower floors all come out right.

import { blockName } from '../../core/blockstate';
import { packKey, registry, unpackKey } from '../../core/voxels';
import type { ShapeOutput } from '../context';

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
  /** Non-air blocks of the building's own parts. */
  private solid = new Map<number, number>();
  private interior = new Set<number>();
  /** Cells features open up (their interiors, cleared cells and doors). */
  private open = new Set<number>();

  constructor(main: ShapeOutput[], features: ShapeOutput[] = []) {
    for (const out of main) {
      for (const [k, id] of out.soft) if (id && !this.solid.has(k)) this.solid.set(k, id);
      for (const [k, id] of out.hard) {
        if (id) this.solid.set(k, id);
        else if (this.solid.has(k) && !out.soft.has(k)) this.solid.delete(k);
      }
      for (const k of out.interior) this.interior.add(k);
      for (const [k, id] of out.hard) if (id && /_door\[/.test(registry.state(id))) this.open.add(k);
    }
    for (const out of features) {
      for (const k of out.interior) this.open.add(k);
      for (const [k, id] of out.hard) if (!id || /_door\[/.test(registry.state(id))) this.open.add(k);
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

  /** A doorway or a feature opening (porch door, bay window, balcony) at this cell. */
  isOpening(x: number, y: number, z: number): boolean {
    return this.open.has(packKey(x, y, z));
  }

  /** Glass, bars or an opening: nothing tall should stand against it. */
  isWindow(x: number, y: number, z: number): boolean {
    if (this.isOpening(x, y, z)) return true;
    const s = this.state(x, y, z);
    if (!s) return !this.isRoom(x, y, z);
    return /glass|_pane|_bars|_door$|trapdoor/.test(blockName(s));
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
