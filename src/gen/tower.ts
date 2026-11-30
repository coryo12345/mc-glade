import { dirFromVector, withProps } from '../core/blockstate';
import { hash3 } from '../core/rng';
import { packKey } from '../core/voxels';
import type { GenContext } from './context';
import { applyWeathering, standing } from './decor';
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

/**
 * `hollow`: no interior floors and no clearing of the inside (for turrets built into another
 * building, whose floors should stay).
 */
export function genTower(s: TowerShape, g: GenContext, opts: { hollow?: boolean; plinth?: boolean; flag?: boolean } = {}): void {
  const plinth = opts.plinth ?? true;
  const r = clamp(s.radius, 1, 16);
  const h = clamp(s.height, 3, 96);
  const { cx, cz } = s;
  const by = s.baseY;
  const disk = diskCells(r);
  const ring = ringCells(r);
  const ringSet = new Set(ring.map(([a, b]) => `${a},${b}`));
  g.span = [by - 1, by + h];
  for (const [dx, dz] of disk) {
    if (ringSet.has(`${dx},${dz}`)) continue;
    for (let y = by - 1; y < by + h; y++) g.inside(cx + dx, y, cz + dz);
  }

  for (const [dx, dz] of disk) {
    const x = cx + dx;
    const z = cz + dz;
    g.set(x, by - 1, z, g.role(ringSet.has(`${dx},${dz}`) ? (plinth ? 'foundation' : 'trim') : 'floor', x, by - 1, z, 'minecraft:cobblestone'));
    if (!ringSet.has(`${dx},${dz}`) && !opts.hollow) {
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
      g.set(x, y, z, g.role(yy === 0 && plinth ? 'foundation' : 'wall', x, y, z, 'minecraft:stone_bricks'));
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
        // No arrow slit right above the door.
        if (s.door && yy === 3 && dx === 0 && dz === r) continue;
        for (const y of [by + yy, by + yy + 1]) {
          g.deco(cx + dx, y, cz + dz, g.role('window', cx + dx, y, cz + dz, 'minecraft:glass_pane'));
          if (s.details) g.out.fx.push({ kind: 'window', x: cx + dx + 0.5 - Math.sign(dx) * 0.65, y: y + 0.5, z: cz + dz + 0.5 - Math.sign(dz) * 0.65, at: packKey(cx + dx, y, cz + dz) });
        }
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
    if (s.details) {
      // Lanterns either side of the door, and a short path out.
      for (const dx of [-1, 1]) g.deco(x + dx, by, z + 1, standing(g.role('light', x + dx, by, z + 1, 'minecraft:lantern')));
      for (let k = 1; k <= 2; k++) g.soft(x, by - 1, z + k, g.role('path', x, by - 1, z + k, 'minecraft:gravel'));
    }
  }

  const yTop = by + h;
  const finish = (poleBase: number, pole: number) => {
    if (opts.flag ?? s.details) flag(g, cx, poleBase, cz, s.seed, pole);
    applyWeathering(g, s.weathering, by);
  };
  g.trace = g.out.roof;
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
    g.trace = null;
    // A taller pole on a flat roof, so the flag clears the battlements.
    finish(yTop, 5);
    return;
  }

  // Cone roof: concentric rings of inward-facing stairs; steep cones add a full-block ring per step.
  const R = r + 1;
  let y = yTop - 1;
  let k = 0;
  g.span = [yTop - 1, yTop - 1 + (s.steep ? 2 * R : R)];
  for (;;) {
    // Steep: eave stairs, then alternating full-block / stair rings per radius step (2:1 slope).
    const rad = s.steep ? R - Math.ceil(k / 2) : R - k;
    if (rad <= 0) break;
    const fullRing = s.steep && k % 2 === 1;
    const ringNow = ringCells(rad);
    const ringNowSet = new Set(ringNow.map(([a, b]) => `${a},${b}`));
    for (const [dx, dz] of ringNow) {
      const x = cx + dx;
      const z = cz + dz;
      if (fullRing) g.set(x, y, z, g.role('roofBlock', x, y, z, 'minecraft:deepslate_tiles'));
      else {
        const facing = dirFromVector(-dx, -dz);
        g.set(x, y, z, withProps(g.role('roofStairs', x, y, z, 'minecraft:deepslate_tile_stairs'), { facing, half: 'bottom', waterlogged: 'false' }));
      }
    }
    // Fill the inside of the layer so the roof is closed from below. The fill counts as interior
    // so another building's roof crossing the cone is hidden inside it.
    // (Everything inside the ring: the ring of radius rad and the disk of radius rad-1 don't
    // always meet, which used to leave holes in big cones.)
    for (const [dx, dz] of diskCells(rad)) {
      if (ringNowSet.has(`${dx},${dz}`)) continue;
      if (!g.has(cx + dx, y, cz + dz)) g.set(cx + dx, y, cz + dz, g.role('roofBlock', cx + dx, y, cz + dz, 'minecraft:deepslate_tiles'));
      if (dx * dx + dz * dz < (r - 0.5) * (r - 0.5)) g.inside(cx + dx, y, cz + dz);
    }
    k++;
    y++;
  }
  g.set(cx, y, cz, g.role('roofBlock', cx, y, cz, 'minecraft:deepslate_tiles'));
  g.set(cx, y + 1, cz, g.role('fence', cx, y + 1, cz, 'minecraft:cobblestone_wall'));
  g.trace = null;
  finish(y + 2, 4);
}

/** Two-colour combinations for flags (field, stripe). */
const FLAG_COLORS: [string, string][] = [
  ['red', 'yellow'],
  ['blue', 'white'],
  ['white', 'red'],
  ['purple', 'yellow'],
  ['green', 'white'],
  ['black', 'yellow'],
  ['light_blue', 'white'],
  ['red', 'white'],
  ['cyan', 'orange'],
  ['yellow', 'blue'],
];

/**
 * A flagpole with a pointed finial and a tapering two-colour pennant flying from its top,
 * pointing away in a direction (and colours) that vary per tower.
 */
function flag(g: GenContext, x: number, y: number, z: number, seed: number, height: number): void {
  const pole = withProps(g.role('fence', x, y, z, 'minecraft:oak_fence'), {});
  for (let i = 0; i < height; i++) g.set(x, y + i, z, pole);
  g.set(x, y + height, z, 'minecraft:lightning_rod[facing=up,powered=false,waterlogged=false]');
  const hsh = hash3(x, y, z, seed);
  const [vx, vz] = ([[1, 0], [0, 1], [-1, 0], [0, -1]] as const)[hsh % 4];
  const [field, stripe] = FLAG_COLORS[(hsh >>> 2) % FLAG_COLORS.length].map((c) => `minecraft:${c}_wool`);
  // Rows from the top of the pole down: long field, stripe, short field: a pennant tapering away.
  const rows: [number, number, string][] = [
    [height - 1, 4, field],
    [height - 2, 3, stripe],
    [height - 3, 2, field],
  ];
  for (const [dy, len, wool] of rows) for (let k = 1; k <= len; k++) g.set(x + vx * k, y + dy, z + vz * k, wool);
}
