// A building's interior: floor levels from its shell, the resolved floor plans, and every block
// that goes inside (partitions, doors, stairs, furniture, lamps).

import { withProps } from '../../core/blockstate';
import type { Palette } from '../../core/palette';
import { packKey, registry } from '../../core/voxels';
import type { ShapeOutput } from '../context';
import { clamp, type HouseShape, type TowerShape } from '../shapes';
import { furnishFloor, makeKit } from './furnish';
import { type BuildingInfo, type ResolvedInterior, resolveInterior, rng } from './layout';
import { normalizeInterior } from './plan';
import { findLevels, Space, unck } from './space';

export interface InteriorOutput {
  resolved: ResolvedInterior;
  space: Space;
  /** Blocks of the building's own shell to remove (holes for stairs). */
  cut: number[];
  /** Blocks that go in even over the building's own shell (stairs, outside doors). */
  replace: [number, number][];
  /** Partitions and doors: placed only into free space inside the building, each group all or nothing. */
  groups: [number, number][][];
  /** Furniture, rugs and lamps, placed the same way. */
  furniture: [number, number][][];
}

export function buildingInfo(s: HouseShape | TowerShape): BuildingInfo {
  if (s.kind === 'house') {
    return { kind: 'house', origin: [Math.min(s.x0, s.x1), Math.min(s.z0, s.z1)], floors: clamp(s.floors, 1, 8), seed: s.seed };
  }
  return { kind: 'tower', origin: [s.cx, s.cz], floors: 99, seed: s.seed, centre: [s.cx, s.cz] };
}

/** Levels and floor plans only (no blocks): what the interior editor shows. */
export function planInterior(s: HouseShape | TowerShape, main: ShapeOutput[], features: ShapeOutput[]): { resolved: ResolvedInterior; space: Space } {
  const space = new Space(main, features);
  const b = buildingInfo(s);
  const levels = findLevels(space, { kind: b.kind, floors: b.floors });
  const plan = normalizeInterior(s.interior);
  return { resolved: resolveInterior(plan, b, space, levels), space };
}

/** A building's interior; without a plan (or switched off) the floors are still worked out, but nothing is built. */
export function genInterior(s: HouseShape | TowerShape, main: ShapeOutput[], features: ShapeOutput[], palette: Palette): InteriorOutput {
  const { resolved, space } = planInterior(s, main, features);
  const out: InteriorOutput = { resolved, space, cut: [], replace: [], groups: [], furniture: [] };
  if (!s.interior?.enabled) return out;
  const plan = normalizeInterior(s.interior);
  const kit = makeKit(palette, s.seed);
  const id = (st: string) => registry.id(st);
  const group = (blocks: [number, number, number, string][]) => {
    if (blocks.length) out.groups.push(blocks.map(([x, y, z, st]) => [packKey(x, y, z), id(st)]));
  };
  for (const f of resolved.floors) {
    const y = f.level.y;
    const rnd = rng(f.plan.seed + 5);
    // Partition walls, with doors and doorways.
    for (const c of f.walls) {
      const [x, z] = unck(c);
      const h = f.level.head.get(c) ?? f.level.height;
      const door = f.doors.get(c);
      const col: [number, number, number, string][] = [];
      for (let dy = door ? 2 : 0; dy < h; dy++) col.push([x, y + dy, z, kit.wall(x, y + dy, z)]);
      if (door && !door.open) {
        const base = { facing: door.facing, hinge: rnd() < 0.5 ? 'left' : 'right', open: 'false', powered: 'false' };
        col.push([x, y, z, withProps(kit.door, { ...base, half: 'lower' })], [x, y + 1, z, withProps(kit.door, { ...base, half: 'upper' })]);
      }
      group(col);
    }
    // Doors the user put in the outside walls.
    for (const d of f.doors.values()) {
      if (!d.exterior) continue;
      const base = { facing: d.facing, hinge: 'left', open: 'false', powered: 'false' };
      out.replace.push([packKey(d.x, y, d.z), id(withProps(kit.door, { ...base, half: 'lower' }))]);
      out.replace.push([packKey(d.x, y + 1, d.z), id(withProps(kit.door, { ...base, half: 'upper' }))]);
    }
    // Stairs, ladders and spirals up to the next floor.
    for (const st of f.up) {
      for (const [x, hy, z] of st.holes) out.cut.push(packKey(x, hy, z));
      for (const s of st.steps) out.replace.push([packKey(s.x, s.y, s.z), id(withProps(kit.stairs, { facing: s.facing, half: s.top ? 'top' : 'bottom', shape: 'straight', waterlogged: 'false' }))]);
      for (const l of st.ladders) out.replace.push([packKey(l.x, l.y, l.z), id(`minecraft:ladder[facing=${l.facing},waterlogged=false]`)]);
      for (const [x, py, z] of st.posts) out.replace.push([packKey(x, py, z), id(kit.post)]);
      for (const [x, ry, z] of st.rails) out.replace.push([packKey(x, ry, z), id(kit.fence)]);
    }
    for (const g of furnishFloor(f, space, kit, plan.density)) if (g.length) out.furniture.push(g.map(([x, gy, z, st]) => [packKey(x, gy, z), id(st)]));
  }
  return out;
}
