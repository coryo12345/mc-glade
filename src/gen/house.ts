import { type Dir, OPPOSITE, withProps } from '../core/blockstate';
import type { GenContext } from './context';
import { clamp, type HouseShape } from './shapes';

/** Evenly spaced, centred window indices (0-based) along a wall run of length L. */
export function windowPositions(L: number, spacing: number): number[] {
  if (L <= 0) return [];
  // Keep the cells next to corners solid on longer walls.
  const lo = L >= 4 ? 1 : 0;
  const hi = L >= 4 ? L - 2 : L - 1;
  const U = hi - lo + 1;
  if (U <= 0) return [];
  const sp = Math.max(1, spacing);
  const n = Math.floor((U - 1) / sp) + 1;
  const start = lo + Math.floor((U - ((n - 1) * sp + 1)) / 2);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(start + i * sp);
  return out;
}

const F = {
  foundation: 'minecraft:cobblestone',
  wall: 'minecraft:oak_planks',
  accent: 'minecraft:oak_log',
  floor: 'minecraft:spruce_planks',
  window: 'minecraft:glass_pane',
  stairs: 'minecraft:spruce_stairs',
  slab: 'minecraft:spruce_slab',
  roofBlock: 'minecraft:spruce_planks',
  trim: 'minecraft:spruce_planks',
  door: 'minecraft:oak_door',
};

interface Side {
  dir: Dir;
  cells: [number, number][];
}

export function genHouse(s: HouseShape, g: GenContext): void {
  const x0 = Math.min(s.x0, s.x1);
  const x1 = Math.max(s.x0, s.x1);
  const z0 = Math.min(s.z0, s.z1);
  const z1 = Math.max(s.z0, s.z1);
  const by = s.baseY;

  if (x1 - x0 < 2 || z1 - z0 < 2) {
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) g.set(x, by - 1, z, g.role('foundation', x, by - 1, z, F.foundation));
    return;
  }

  const fh = clamp(s.floorHeight, 3, 12);
  const floors = clamp(s.floors, 1, 8);
  const H = floors * fh;
  const yTop = by + H;
  const W = x1 - x0 + 1;
  const D = z1 - z0 + 1;
  const onPerim = (x: number, z: number) => x === x0 || x === x1 || z === z0 || z === z1;
  const isCorner = (x: number, z: number) => (x === x0 || x === x1) && (z === z0 || z === z1);

  // Ground slab and interior floors / ceilings.
  for (let x = x0; x <= x1; x++) {
    for (let z = z0; z <= z1; z++) {
      g.set(x, by - 1, z, onPerim(x, z) ? g.role('foundation', x, by - 1, z, F.foundation) : g.role('floor', x, by - 1, z, F.floor));
      if (!onPerim(x, z)) {
        for (let f = 1; f <= floors; f++) g.set(x, by + f * fh, z, g.role('floor', x, by + f * fh, z, F.floor));
        for (let y = by; y < yTop; y++) if ((y - by) % fh !== 0) g.clear(x, y, z);
        g.clear(x, by, z);
      }
    }
  }

  // Walls: plinth, wall fill, pillars and beams.
  for (let x = x0; x <= x1; x++) {
    for (let z = z0; z <= z1; z++) {
      if (!onPerim(x, z)) continue;
      for (let yy = 0; yy <= H; yy++) {
        const y = by + yy;
        let st: string;
        if (yy === 0) st = g.role('foundation', x, y, z, F.foundation);
        else if (isCorner(x, z) && s.pillars) st = g.oriented('accent', x, y, z, F.accent, 'y');
        else if (yy % fh === 0 && s.beams) {
          const axis = isCorner(x, z) ? 'y' : z === z0 || z === z1 ? 'x' : 'z';
          st = g.oriented('accent', x, y, z, F.accent, axis);
        } else st = g.role('wall', x, y, z, F.wall);
        g.set(x, y, z, st);
      }
    }
  }

  // Wall runs (excluding corners) for windows and the door.
  const run = (fromX: number, fromZ: number, dx: number, dz: number, len: number) =>
    Array.from({ length: len }, (_, i) => [fromX + dx * i, fromZ + dz * i] as [number, number]);
  const sides: Side[] = [
    { dir: 'north', cells: run(x0 + 1, z0, 1, 0, W - 2) },
    { dir: 'south', cells: run(x0 + 1, z1, 1, 0, W - 2) },
    { dir: 'west', cells: run(x0, z0 + 1, 0, 1, D - 2) },
    { dir: 'east', cells: run(x1, z0 + 1, 0, 1, D - 2) },
  ];

  for (const side of sides) {
    const idx = windowPositions(side.cells.length, s.windowSpacing);
    for (let f = 0; f < floors; f++) {
      const lo = f * fh + 2;
      const hi = Math.min(f * fh + fh - 1, Math.max(lo, f * fh + fh - 2));
      for (const i of idx) {
        const [x, z] = side.cells[i];
        for (let yy = lo; yy <= hi; yy++) g.set(x, by + yy, z, g.role('window', x, by + yy, z, F.window));
      }
    }
  }

  if (s.door) {
    const side = sides.find((sd) => sd.dir === s.doorSide) ?? sides[1];
    if (side.cells.length > 0) {
      const [x, z] = side.cells[Math.floor((side.cells.length - 1) / 2)];
      const door = g.role('door', x, by, z, F.door);
      const base = { facing: OPPOSITE[side.dir], hinge: 'left', open: 'false', powered: 'false' };
      g.set(x, by, z, withProps(door, { ...base, half: 'lower' }));
      g.set(x, by + 1, z, withProps(door, { ...base, half: 'upper' }));
      if (fh <= 3) g.set(x, by + 2, z, g.role('wall', x, by + 2, z, F.wall));
    }
  }

  // ---- Roof ---------------------------------------------------------------------------------
  const o = clamp(s.overhang, 0, 4);
  const yAt = (i: number) => yTop + 1 + i - o;
  const stair = (x: number, y: number, z: number, facing: Dir) =>
    withProps(g.role('roofStairs', x, y, z, F.stairs), { facing, half: 'bottom', waterlogged: 'false' });
  const slab = (x: number, y: number, z: number) =>
    withProps(g.role('roofSlab', x, y, z, F.slab), { type: 'bottom', waterlogged: 'false' });
  let roofPeak = yTop;

  if (s.roof === 'gable') {
    const axis = s.roofAxis === 'auto' ? (W >= D ? 'x' : 'z') : s.roofAxis;
    const P = (u: number, v: number): [number, number] => (axis === 'x' ? [u, v] : [v, u]);
    const [u0, u1, v0, v1] = axis === 'x' ? [x0, x1, z0, z1] : [z0, z1, x0, x1];
    const lowFacing: Dir = axis === 'x' ? 'south' : 'east';
    const highFacing: Dir = axis === 'x' ? 'north' : 'west';
    for (let i = 0; ; i++) {
      const va = v0 - o + i;
      const vb = v1 + o - i;
      if (va > vb) break;
      const y = yAt(i);
      roofPeak = Math.max(roofPeak, y);
      for (let u = u0 - o; u <= u1 + o; u++) {
        if (va === vb) {
          const [x, z] = P(u, va);
          if (i > 0) g.set(x, y - 1, z, g.role('roofBlock', x, y - 1, z, F.roofBlock));
          g.set(x, y, z, slab(x, y, z));
        } else {
          const [ax, az] = P(u, va);
          const [bx, bz] = P(u, vb);
          g.set(ax, y, az, stair(ax, y, az, lowFacing));
          g.set(bx, y, bz, stair(bx, y, bz, highFacing));
        }
      }
      if (va === vb) break;
    }
    // Gable end walls fill the triangle under the roof.
    for (const u of [u0, u1]) {
      for (let v = v0; v <= v1; v++) {
        const i = Math.min(v - (v0 - o), v1 + o - v);
        const top = yAt(i) - 1;
        for (let y = yTop + 1; y <= top; y++) {
          const [x, z] = P(u, v);
          g.set(x, y, z, g.role('wall', x, y, z, F.wall));
        }
      }
      // Attic window(s) in the middle of the gable.
      const vm = [Math.floor((v0 + v1) / 2), Math.ceil((v0 + v1) / 2)];
      for (const v of new Set(vm)) {
        const i = Math.min(v - (v0 - o), v1 + o - v);
        if (yAt(i) - 1 - yTop >= 3) {
          const [x, z] = P(u, v);
          g.set(x, yTop + 2, z, g.role('window', x, yTop + 2, z, F.window));
        }
      }
    }
  } else if (s.roof === 'hip') {
    let xmin = x0 - o;
    let xmax = x1 + o;
    let zmin = z0 - o;
    let zmax = z1 + o;
    for (let k = 0; xmin <= xmax && zmin <= zmax; k++) {
      const y = yAt(k);
      roofPeak = Math.max(roofPeak, y);
      if (xmin === xmax || zmin === zmax) {
        for (let x = xmin; x <= xmax; x++) {
          for (let z = zmin; z <= zmax; z++) {
            if (k > 0) g.set(x, y - 1, z, g.role('roofBlock', x, y - 1, z, F.roofBlock));
            g.set(x, y, z, slab(x, y, z));
          }
        }
        break;
      }
      for (let x = xmin; x <= xmax; x++) {
        for (let z = zmin; z <= zmax; z++) {
          if (x !== xmin && x !== xmax && z !== zmin && z !== zmax) continue;
          const facing: Dir = z === zmin ? 'south' : z === zmax ? 'north' : x === xmin ? 'east' : 'west';
          g.set(x, y, z, stair(x, y, z, facing));
        }
      }
      xmin++;
      xmax--;
      zmin++;
      zmax--;
    }
  } else if (s.roof === 'flat') {
    for (let x = x0; x <= x1; x++) {
      for (let z = z0; z <= z1; z++) {
        if (!onPerim(x, z)) continue;
        g.set(x, yTop + 1, z, g.role('trim', x, yTop + 1, z, F.trim));
        if ((x + z) % 2 === 0) g.set(x, yTop + 2, z, g.role('trim', x, yTop + 2, z, F.trim));
      }
    }
    roofPeak = yTop + 2;
  }

  if (s.chimney) {
    const cx = x1 - 1;
    const cz = z0 + 1;
    for (let y = by; y <= roofPeak + 2; y++) g.set(cx, y, cz, g.role('foundation', cx, y, cz, F.foundation));
  }
}
