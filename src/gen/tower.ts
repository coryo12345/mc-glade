import { dirFromVector, withProps } from '../core/blockstate';
import type { GenContext } from './context';
import { clamp, type TowerShape } from './shapes';

export function inDisk(dx: number, dz: number, r: number): boolean {
  return dx * dx + dz * dz < (r + 0.5) * (r + 0.5);
}

/** Cells of a filled disk of radius r (relative offsets). */
export function diskCells(r: number): [number, number][] {
  const out: [number, number][] = [];
  const R = Math.ceil(r) + 1;
  for (let dx = -R; dx <= R; dx++) for (let dz = -R; dz <= R; dz++) if (inDisk(dx, dz, r)) out.push([dx, dz]);
  return out;
}

/** Outline of a disk: cells in the disk with a 4-neighbour outside it (always a closed loop). */
export function ringCells(r: number): [number, number][] {
  if (r <= 0) return [[0, 0]];
  return diskCells(r).filter(
    ([dx, dz]) => !inDisk(dx + 1, dz, r) || !inDisk(dx - 1, dz, r) || !inDisk(dx, dz + 1, r) || !inDisk(dx, dz - 1, r),
  );
}

export function genTower(s: TowerShape, g: GenContext): void {
  const r = clamp(s.radius, 1, 16);
  const h = clamp(s.height, 3, 96);
  const { cx, cz } = s;
  const by = s.baseY;
  const disk = diskCells(r);
  const ring = ringCells(r);
  const ringSet = new Set(ring.map(([a, b]) => `${a},${b}`));

  for (const [dx, dz] of disk) {
    const x = cx + dx;
    const z = cz + dz;
    g.set(x, by - 1, z, g.role(ringSet.has(`${dx},${dz}`) ? 'foundation' : 'floor', x, by - 1, z, 'minecraft:cobblestone'));
    if (!ringSet.has(`${dx},${dz}`)) {
      for (let y = by; y < by + h; y++) {
        if ((y - by) % 6 === 5 && y < by + h - 2) g.set(x, y, z, g.role('floor', x, y, z, 'minecraft:spruce_planks'));
        else g.clear(x, y, z);
      }
    }
  }
  for (const [dx, dz] of ring) {
    const x = cx + dx;
    const z = cz + dz;
    for (let yy = 0; yy < h; yy++) {
      const y = by + yy;
      g.set(x, y, z, g.role(yy === 0 ? 'foundation' : 'wall', x, y, z, 'minecraft:stone_bricks'));
    }
  }

  // Arrow-slit windows at the four cardinal points.
  const cardinals: [number, number][] = [
    [r, 0],
    [-r, 0],
    [0, r],
    [0, -r],
  ];
  if (s.windows) {
    for (let yy = 3; yy < h - 2; yy += 6) {
      for (const [dx, dz] of cardinals) {
        if (s.door && dx === 0 && dz === r && yy < 3) continue;
        for (const y of [by + yy, by + yy + 1]) g.set(cx + dx, y, cz + dz, g.role('window', cx + dx, y, cz + dz, 'minecraft:glass_pane'));
      }
    }
  }
  if (s.door) {
    const x = cx;
    const z = cz + r;
    const door = g.role('door', x, by, z, 'minecraft:spruce_door');
    const base = { facing: 'north', hinge: 'left', open: 'false', powered: 'false' };
    g.set(x, by, z, withProps(door, { ...base, half: 'lower' }));
    g.set(x, by + 1, z, withProps(door, { ...base, half: 'upper' }));
  }

  const yTop = by + h;
  if (s.roof === 'flat' || s.roof === 'crenellated') {
    for (const [dx, dz] of disk) g.set(cx + dx, yTop - 1, cz + dz, g.role('floor', cx + dx, yTop - 1, cz + dz, 'minecraft:spruce_planks'));
    for (const [dx, dz] of ring) {
      const x = cx + dx;
      const z = cz + dz;
      g.set(x, yTop - 1, z, g.role('trim', x, yTop - 1, z, 'minecraft:smooth_stone'));
      if (s.roof === 'crenellated') {
        g.set(x, yTop, z, g.role('wall', x, yTop, z, 'minecraft:stone_bricks'));
        if ((x + z) % 2 === 0) g.set(x, yTop + 1, z, g.role('wall', x, yTop + 1, z, 'minecraft:stone_bricks'));
      }
    }
    return;
  }

  // Cone roof: concentric rings of inward-facing stairs; steep cones add a full-block ring per step.
  const R = r + 1;
  let y = yTop - 1;
  let k = 0;
  for (;;) {
    // Steep: eave stairs, then alternating full-block / stair rings per radius step (2:1 slope).
    const rad = s.steep ? R - Math.ceil(k / 2) : R - k;
    if (rad <= 0) break;
    const fullRing = s.steep && k % 2 === 1;
    for (const [dx, dz] of ringCells(rad)) {
      const x = cx + dx;
      const z = cz + dz;
      if (fullRing) g.set(x, y, z, g.role('roofBlock', x, y, z, 'minecraft:deepslate_tiles'));
      else {
        const facing = dirFromVector(-dx, -dz);
        g.set(x, y, z, withProps(g.role('roofStairs', x, y, z, 'minecraft:deepslate_tile_stairs'), { facing, half: 'bottom', waterlogged: 'false' }));
      }
    }
    // Fill the inside of the layer so the roof is closed from below.
    for (const [dx, dz] of diskCells(rad - 1)) if (!g.has(cx + dx, y, cz + dz)) g.set(cx + dx, y, cz + dz, g.role('roofBlock', cx + dx, y, cz + dz, 'minecraft:deepslate_tiles'));
    k++;
    y++;
  }
  g.set(cx, y, cz, g.role('roofBlock', cx, y, cz, 'minecraft:deepslate_tiles'));
  g.set(cx, y + 1, cz, g.role('fence', cx, y + 1, cz, 'minecraft:cobblestone_wall'));
}
