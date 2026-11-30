import { type Dir, DIR_VEC, isStairs, OPPOSITE, withProps } from '../core/blockstate';
import { hash3, rand3 } from '../core/rng';
import { packKey, registry, unpackKey } from '../core/voxels';
import type { GenContext } from './context';
import { applyWeathering, bush, flowerAt, groundCover, hanging, POTTED, standing, trapdoorFor } from './decor';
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
  light: 'minecraft:lantern',
  leaves: 'minecraft:oak_leaves',
};

interface Side {
  dir: Dir;
  cells: [number, number][];
}

/** Options for houses generated as parts of other buildings (jetties, lean-tos). */
export interface HouseOpts {
  /** Stone plinth and footing (default true). Without it the base ring is a timber beam, and the
   * interior starts above that layer (it sits on another part's ceiling). */
  plinth?: boolean;
  /** Doorstep path and planting around the base (default true). */
  ground?: boolean;
  /** Height range wall gradients stretch over (defaults to this house's own walls). */
  wallSpan?: [number, number];
  /** Shed roofs: overhang on the high side (defaults to the overhang). */
  shedHighOverhang?: number;
}

export function genHouse(s: HouseShape, g: GenContext, opts: HouseOpts = {}): void {
  const plinth = opts.plinth ?? true;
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
  const wallSpan = opts.wallSpan ?? [by - 1, yTop];
  g.span = wallSpan;
  const beamAxis = (x: number, z: number): 'x' | 'y' | 'z' => (isCorner(x, z) ? 'y' : z === z0 || z === z1 ? 'x' : 'z');

  // Ground slab and interior floors / ceilings.
  for (let x = x0; x <= x1; x++) {
    for (let z = z0; z <= z1; z++) {
      const base = !onPerim(x, z)
        ? g.role('floor', x, by - 1, z, F.floor)
        : plinth
          ? g.role('foundation', x, by - 1, z, F.foundation)
          : g.oriented('accent', x, by - 1, z, F.accent, beamAxis(x, z));
      g.set(x, by - 1, z, base);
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
        if (yy === 0 && plinth) st = g.role('foundation', x, y, z, F.foundation);
        else if (isCorner(x, z) && s.pillars) st = g.oriented('accent', x, y, z, F.accent, 'y');
        else if (yy % fh === 0 && yy > 0 && s.beams) st = g.oriented('accent', x, y, z, F.accent, beamAxis(x, z));
        else st = g.role('wall', x, y, z, F.wall);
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

  // The door goes in the middle of its wall; no window is put above it on the ground floor.
  const doorSide = s.door ? (sides.find((sd) => sd.dir === s.doorSide) ?? sides[1]) : null;
  const doorI = doorSide ? Math.floor((doorSide.cells.length - 1) / 2) : -1;
  const windowIdx = new Map<Dir, Set<number>>();
  for (const side of sides) {
    const idx = windowPositions(side.cells.length, s.windowSpacing);
    windowIdx.set(side.dir, new Set(idx));
    for (let f = 0; f < floors; f++) {
      const lo = f * fh + 2;
      const hi = Math.min(f * fh + fh - 1, Math.max(lo, f * fh + fh - 2));
      for (const i of idx) {
        if (f === 0 && side === doorSide && i === doorI) continue;
        const [x, z] = side.cells[i];
        for (let yy = lo; yy <= hi; yy++) g.deco(x, by + yy, z, g.role('window', x, by + yy, z, F.window));
        // Most windows are lit at night (the house has interior lamps unless it is plain).
        if (s.details !== 'plain' && hash3(i, f, side.cells.length, s.seed) % 5 !== 0) {
          const v = DIR_VEC[side.dir];
          for (let yy = lo; yy <= hi; yy++) g.out.fx.push({ kind: 'window', x: x + 0.5 - v[0] * 0.65, y: by + yy + 0.5, z: z + 0.5 - v[2] * 0.65, at: packKey(x, by + yy, z) });
        }
      }
    }
  }

  let doorAt: { x: number; z: number; dir: Dir; i: number } | null = null;
  if (s.door) {
    const side = sides.find((sd) => sd.dir === s.doorSide) ?? sides[1];
    if (side.cells.length > 0) {
      const i = Math.floor((side.cells.length - 1) / 2);
      const [x, z] = side.cells[i];
      doorAt = { x, z, dir: side.dir, i };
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
  // Gradients on the roof run from the eaves to the ridge.
  const ridgeRows = (len: number) => Math.floor((len - 1 + 2 * o) / 2);
  const gableAxis = s.roofAxis === 'auto' ? (W >= D ? 'x' : 'z') : s.roofAxis;
  const rows = s.roof === 'gable' ? ridgeRows(gableAxis === 'x' ? D : W) : ridgeRows(Math.min(W, D));
  g.span = [yAt(0), Math.max(yAt(0) + 1, yAt(rows))];
  // Everything the roof (and chimney) writes stays part of the shell, not the interior.
  const roofCells = new Set<number>();
  g.trace = roofCells;
  const stair = (x: number, y: number, z: number, facing: Dir) =>
    withProps(g.role('roofStairs', x, y, z, F.stairs), { facing, half: 'bottom', waterlogged: 'false' });
  const slab = (x: number, y: number, z: number) =>
    withProps(g.role('roofSlab', x, y, z, F.slab), { type: 'bottom', waterlogged: 'false' });
  let roofPeak = yTop;

  if (s.roof === 'gable') {
    const axis = gableAxis;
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
          g.span = [wallSpan[0], Math.max(wallSpan[1], top)];
          g.set(x, y, z, g.role('wall', x, y, z, F.wall));
        }
        g.span = [yAt(0), Math.max(yAt(0) + 1, yAt(rows))];
      }
      // Attic window(s) in the middle of the gable.
      const vm = [Math.floor((v0 + v1) / 2), Math.ceil((v0 + v1) / 2)];
      for (const v of new Set(vm)) {
        const i = Math.min(v - (v0 - o), v1 + o - v);
        if (yAt(i) - 1 - yTop >= 3) {
          const [x, z] = P(u, v);
          g.deco(x, yTop + 2, z, g.role('window', x, yTop + 2, z, F.window));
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
  } else if (s.roof === 'shed') {
    // A single slope of slabs rising half a block per row toward the high side.
    const sh = shedGeometry(s, x0, x1, z0, z1, o, opts.shedHighOverhang ?? o);
    g.span = [yTop, yTop + 1 + Math.ceil(sh.n / 2)];
    for (let i = 0; i < sh.n; i++) {
      const v = sh.vLow + sh.step * i;
      const { y, top } = shedRow(i, o, yTop);
      roofPeak = Math.max(roofPeak, y);
      const inWall = v >= sh.v0 && v <= sh.v1;
      for (let u = sh.u0 - o; u <= sh.u1 + o; u++) {
        const [x, z] = sh.P(u, v);
        // Over the side walls a top-half row would leave a gap under it: use a full roof block.
        if (top && inWall && (u === sh.u0 || u === sh.u1)) g.set(x, y, z, g.role('roofBlock', x, y, z, F.roofBlock));
        else g.set(x, y, z, withProps(g.role('roofSlab', x, y, z, F.slab), { type: top ? 'top' : 'bottom', waterlogged: 'false' }));
      }
      if (!inWall) continue;
      g.span = wallSpan;
      const highWall = v === sh.vHighWall;
      for (let u = sh.u0; u <= sh.u1; u++) {
        if (!highWall && u !== sh.u0 && u !== sh.u1) continue;
        const [x, z] = sh.P(u, v);
        for (let yy = yTop + 1; yy < y; yy++) g.set(x, yy, z, g.role('wall', x, yy, z, F.wall));
      }
      g.span = [yTop, yTop + 1 + Math.ceil(sh.n / 2)];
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
    const top = roofPeak + 2;
    for (let y = by; y < top; y++) g.set(cx, y, cz, g.role('foundation', cx, y, cz, F.foundation));
    // A lit campfire as the chimney pot (it gives real smoke in game), boxed in by open trapdoors
    // standing against its four sides.
    g.set(cx, top, cz, 'minecraft:campfire[facing=north,lit=true,signal_fire=false,waterlogged=false]');
    const trap = trapdoorFor(g.role('door', cx, top, cz, F.door));
    for (const d of ['north', 'south', 'east', 'west'] as Dir[]) {
      const v = DIR_VEC[d];
      g.deco(cx + v[0], top, cz + v[2], withProps(trap, { facing: d, half: 'bottom', open: 'true', powered: 'false', waterlogged: 'false' }));
    }
    g.out.fx.push({ kind: 'smoke', x: cx + 0.5, y: top + 0.8, z: cz + 0.5, at: packKey(cx, top, cz) });
  }
  g.trace = null;
  thickenOverhang(g, roofCells, (x, z) => x >= x0 && x <= x1 && z >= z0 && z <= z1);
  for (const k of roofCells) g.out.roof.add(k);
  g.span = wallSpan;

  // Interior volume: everything strictly inside the walls, from the ground floor up to the
  // underside of the roof.
  const surface = (x: number, z: number): number => {
    if (s.roof === 'gable') {
      const v = gableAxis === 'x' ? z : x;
      const [va, vb] = gableAxis === 'x' ? [z0, z1] : [x0, x1];
      return yAt(Math.min(v - (va - o), vb + o - v));
    }
    if (s.roof === 'hip') return yAt(Math.min(x - (x0 - o), x1 + o - x, z - (z0 - o), z1 + o - z));
    if (s.roof === 'shed') {
      const sh = shedGeometry(s, x0, x1, z0, z1, o, opts.shedHighOverhang ?? o);
      return shedRow(Math.abs(sh.alongX ? z - sh.vLow : x - sh.vLow), o, yTop).y;
    }
    return yTop + 1;
  };
  for (let x = x0 + 1; x < x1; x++) {
    for (let z = z0 + 1; z < z1; z++) {
      const top = Math.max(yTop + 1, surface(x, z));
      for (let y = opts.plinth === false ? by : by - 1; y < top; y++) if (!roofCells.has(packKey(x, y, z)) || y <= yTop) g.inside(x, y, z);
    }
  }
  if (s.chimney) for (let y = by; y <= roofPeak + 2; y++) g.out.interior.delete(packKey(x1 - 1, y, z0 + 1));

  const level = s.details === 'lush' ? 2 : s.details === 'plain' ? 0 : 1;
  if (level > 0) {
    houseDetails(g, s, { x0, x1, z0, z1, by, fh, floors, sides, windowIdx, doorAt, level, ground: opts.ground ?? true });
  }
  applyWeathering(g, s.weathering, by);
}

interface HouseInfo {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  by: number;
  fh: number;
  floors: number;
  sides: Side[];
  windowIdx: Map<Dir, Set<number>>;
  doorAt: { x: number; z: number; dir: Dir; i: number } | null;
  level: number;
  ground: boolean;
}

/**
 * A jettied house is built as two parts that merge: the ground floor on the drawn footprint, and
 * the upper floors and roof one block larger all round, carried on stair brackets.
 */
export function jettyParts(s: HouseShape): { sub: string; shape: HouseShape; opts: HouseOpts }[] {
  const x0 = Math.min(s.x0, s.x1);
  const x1 = Math.max(s.x0, s.x1);
  const z0 = Math.min(s.z0, s.z1);
  const z1 = Math.max(s.z0, s.z1);
  const floors = clamp(s.floors, 1, 8);
  const fh = clamp(s.floorHeight, 3, 12);
  const gf = fh;
  const by = s.baseY;
  const wallSpan: [number, number] = [by - 1, by + gf + 1 + (floors - 1) * fh];
  const ground: HouseShape = { ...s, x0, x1, z0, z1, floors: 1, floorHeight: gf, roof: 'none', chimney: false, jetty: false, features: [] };
  const upper: HouseShape = { ...s, x0: x0 - 1, x1: x1 + 1, z0: z0 - 1, z1: z1 + 1, baseY: by + gf + 1, floors: floors - 1, door: false, jetty: false, features: [] };
  // The upper part is composed first so the ground floor's top beam ring (under the overhang)
  // stays a beam instead of being covered by the upper floor's boards.
  return [
    { sub: '', shape: upper, opts: { plinth: false, ground: false, wallSpan } },
    { sub: 'ground', shape: ground, opts: { wallSpan } },
  ];
}

/** Stair brackets under a jetty's overhang. */
export function jettyBrackets(g: GenContext, s: HouseShape): void {
  const x0 = Math.min(s.x0, s.x1) - 1;
  const x1 = Math.max(s.x0, s.x1) + 1;
  const z0 = Math.min(s.z0, s.z1) - 1;
  const z1 = Math.max(s.z0, s.z1) + 1;
  const y = s.baseY + clamp(s.floorHeight, 3, 12) - 1;
  for (let x = x0; x <= x1; x++) {
    for (let z = z0; z <= z1; z++) {
      const onX = x === x0 || x === x1;
      const onZ = z === z0 || z === z1;
      if (onX === onZ || (x + z) % 2 !== 0) continue; // edges only, not corners; every other block
      const facing: Dir = z === z0 ? 'south' : z === z1 ? 'north' : x === x0 ? 'east' : 'west';
      g.soft(x, y, z, withProps(g.role('roofStairs', x, y, z, F.stairs), { facing, half: 'top', waterlogged: 'false' }));
    }
  }
}

/**
 * Thicken a stair roof's overhang: under every roof stair standing outside the walls (except the
 * lowest one of each slope), an upside-down stair facing the other way. Seen from below, the steps then join into a solid
 * sloped underside instead of touching only at their corners. The new stairs only fill empty
 * space and count as roof (so they are trimmed or kept along with the stair above).
 */
export function thickenOverhang(g: GenContext, roof: Set<number>, insideWalls: (x: number, z: number) => boolean): void {
  for (const k of [...roof]) {
    const id = g.out.hard.get(k);
    if (!id) continue;
    const st = registry.state(id);
    if (!isStairs(st) || !st.includes('half=bottom')) continue;
    const [x, y, z] = unpackKey(k);
    if (insideWalls(x, z) || !g.isFree(x, y - 1, z)) continue;
    const facing = /facing=(north|south|east|west)/.exec(st)?.[1] as Dir | undefined;
    if (!facing) continue;
    // Only between two steps: the lowest stair of each slope (the eave) is left as it is.
    const v = DIR_VEC[facing];
    const lower = packKey(x - v[0], y - 1, z - v[2]);
    const lowerId = roof.has(lower) ? g.out.hard.get(lower) : undefined;
    if (!lowerId || !isStairs(registry.state(lowerId))) continue;
    g.soft(x, y - 1, z, withProps(st, { facing: OPPOSITE[facing], half: 'top' }));
    roof.add(packKey(x, y - 1, z));
  }
}

/** Layout of a shed roof: rows run along u, the slope climbs along v from vLow. */
export function shedGeometry(s: HouseShape, x0: number, x1: number, z0: number, z1: number, o: number, oHigh: number) {
  const high = s.shedSide ?? 'north';
  const alongX = high === 'north' || high === 'south';
  const [u0, u1, v0, v1] = alongX ? [x0, x1, z0, z1] : [z0, z1, x0, x1];
  const highAtMin = high === 'north' || high === 'west';
  const vLow = highAtMin ? v1 + o : v0 - o;
  const vHigh = highAtMin ? v0 - oHigh : v1 + oHigh;
  return {
    alongX,
    u0,
    u1,
    v0,
    v1,
    vLow,
    step: highAtMin ? -1 : 1,
    n: Math.abs(vHigh - vLow) + 1,
    vHighWall: highAtMin ? v0 : v1,
    P: (u: number, v: number): [number, number] => (alongX ? [u, v] : [v, u]),
  };
}

/** Height of shed roof row i (counted from the low eave); odd half-steps are top slabs. */
export function shedRow(i: number, o: number, yTop: number): { y: number; top: boolean } {
  const half = i - o;
  return { y: yTop + 1 + Math.floor(half / 2), top: ((half % 2) + 2) % 2 === 1 };
}

/** Shutters, flower boxes, door lanterns, a doorstep, interior lights and planting. */
function houseDetails(g: GenContext, s: HouseShape, h: HouseInfo): void {
  const { x0, x1, z0, z1, by, fh, floors, level } = h;
  const seed = s.seed;
  // Per-house variation: not every cozy house gets every detail.
  const hasShutters = level >= 2 || hash3(1, 2, 3, seed) % 3 !== 0;
  const hasBoxes = level >= 2 || hash3(4, 5, 6, seed) % 2 === 0;
  const door = g.role('door', x0, by, z0, F.door);
  const trap = trapdoorFor(door);

  for (const side of h.sides) {
    const v = DIR_VEC[side.dir];
    const idx = h.windowIdx.get(side.dir)!;
    const out = (x: number, z: number): [number, number] => [x + v[0], z + v[2]];
    for (let f = 0; f < floors; f++) {
      const lo = f * fh + 2;
      const hi = Math.min(f * fh + fh - 1, Math.max(lo, f * fh + fh - 2));
      for (const i of idx) {
        if (h.doorAt && h.doorAt.dir === side.dir && h.doorAt.i === i && f === 0) continue;
        // Open trapdoor shutters flat against the wall on both sides of the window.
        if (hasShutters) {
          for (const j of [i - 1, i + 1]) {
            if (j < 0 || j >= side.cells.length || idx.has(j)) continue;
            if (h.doorAt && h.doorAt.dir === side.dir && h.doorAt.i === j && f === 0) continue;
            const [ox, oz] = out(...side.cells[j]);
            for (let yy = lo; yy <= hi; yy++) {
              if (g.isFree(ox, by + yy, oz)) g.deco(ox, by + yy, oz, withProps(trap, { facing: side.dir, half: yy === hi ? 'top' : 'bottom', open: 'true', powered: 'false', waterlogged: 'false' }));
            }
          }
        }
        // Flower box: a closed top-half trapdoor shelf with potted plants above it.
        if (hasBoxes && (f === 0 || level >= 2) && lo >= 2) {
          const [ox, oz] = out(...side.cells[i]);
          const shelfY = by + lo - 1;
          if (g.isFree(ox, shelfY, oz) && g.isFree(ox, shelfY + 1, oz)) {
            // The shelf and its pot stay or go together.
            g.decoGroup([
              [ox, shelfY, oz, withProps(trap, { facing: side.dir, half: 'top', open: 'false', powered: 'false', waterlogged: 'false' })],
              [ox, shelfY + 1, oz, flowerAt(ox, oz, seed, POTTED)],
            ]);
          }
        }
      }
    }
  }

  // Door: a small path doorstep and a lantern (plus a plant on the other side when lush).
  if (h.doorAt && h.ground) {
    const { x, z, dir } = h.doorAt;
    const v = DIR_VEC[dir];
    for (let k = 1; k <= 2; k++) g.soft(x + v[0] * k, by - 1, z + v[2] * k, g.role('path', x + v[0] * k, by - 1, z + v[2] * k, 'minecraft:gravel'));
    const perp: [number, number] = [v[2], -v[0]];
    const sideA = hash3(7, 8, 9, seed) % 2 === 0 ? 1 : -1;
    const lx = x + v[0] + perp[0] * sideA;
    const lz = z + v[2] + perp[1] * sideA;
    if (g.isFree(lx, by, lz)) g.deco(lx, by, lz, standing(g.role('light', lx, by, lz, F.light)));
    if (level >= 2) {
      const px = x + v[0] - perp[0] * sideA;
      const pz = z + v[2] - perp[1] * sideA;
      if (g.isFree(px, by, pz)) g.deco(px, by, pz, flowerAt(px, pz, seed + 1, POTTED));
    }
  }

  // Interior lights: one hanging lamp per floor, centred under the ceiling.
  const cx = Math.floor((x0 + x1) / 2);
  const cz = Math.floor((z0 + z1) / 2);
  // (Furnished interiors bring their own lamps.)
  if (x1 - x0 >= 3 && z1 - z0 >= 3 && !s.interior?.enabled) {
    for (let f = 0; f < floors; f++) {
      const y = by + (f + 1) * fh - 1;
      const light = g.role('light', cx, y, cz, F.light);
      if (/lantern/.test(light)) g.deco(cx, y, cz, hanging(light));
      else g.set(cx, by + f * fh + (f === 0 ? 0 : 1), cz, light);
    }
  }

  // Planting around the base: grass, flowers and the odd bush.
  if (!h.ground) return;
  const density = level >= 2 ? 0.75 : 0.3;
  const leaves = g.role('leaves', x0, by, z0, F.leaves);
  const doorCells = new Set<string>();
  if (h.doorAt) {
    const v = DIR_VEC[h.doorAt.dir];
    for (let k = 1; k <= 2; k++) doorCells.add(`${h.doorAt.x + v[0] * k},${h.doorAt.z + v[2] * k}`);
  }
  for (let x = x0 - 1; x <= x1 + 1; x++) {
    for (let z = z0 - 1; z <= z1 + 1; z++) {
      if (x >= x0 && x <= x1 && z >= z0 && z <= z1) continue;
      if (doorCells.has(`${x},${z}`)) continue;
      const r = rand3(x, by, z, seed + 17);
      if (r > density) continue;
      if (level >= 2 && r < 0.12) bush(g, x, by, z, leaves);
      else groundCover(g, x, by, z, level >= 2 ? 0.6 : 0.3);
    }
  }
}
