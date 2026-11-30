// Floor plans: partition walls, rooms, doors and stairs for each floor of a building, from the
// user's plan or generated from a seed. Purely geometric; furniture and materials come later.

import { clockwise, counterClockwise, type Dir, DIR_VEC, OPPOSITE } from '../../core/blockstate';
import { hash3 } from '../../core/rng';
import type { Side } from '../features';
import type { FloorPlan, InteriorPlan, JoinStyle, RoomLabel, RoomType, StairSpec } from './plan';
import { ck, type Level, type Space, unck } from './space';

export const SIDES4: Side[] = ['north', 'east', 'south', 'west'];

/** Small seeded generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const step = (c: string, d: Dir, n = 1): string => {
  const [x, z] = unck(c);
  const v = DIR_VEC[d];
  return ck(x + v[0] * n, z + v[2] * n);
};

export interface Door {
  x: number;
  z: number;
  /** Direction the door faces (from the door toward one of the rooms it joins; inward for outside doors). */
  facing: Side;
  exterior: boolean;
  /** An open doorway with no door leaf. */
  open: boolean;
  /** Placed by the user (kept when the floor is re-laid out). */
  user: boolean;
}

export interface Room {
  id: number;
  cells: string[];
  set: Set<string>;
  type: RoomType;
  /** Typed by the generator rather than by a label. */
  auto: boolean;
  /** A cell near the middle of the room (where its label goes). */
  label: [number, number];
}

/** A staircase, ladder or spiral between two floors, with every block it needs. */
export interface ResolvedStair {
  spec: StairSpec;
  /** In world coordinates. */
  steps: { x: number; y: number; z: number; facing: Side; top: boolean }[];
  ladders: { x: number; y: number; z: number; facing: Side }[];
  posts: [number, number, number][];
  rails: [number, number, number][];
  /** Floor blocks of the floor above that are cut away. */
  holes: [number, number, number][];
  /** Columns of the lower floor the stairs take up, and of those the ones you can't walk through. */
  lowerUsed: Set<string>;
  lowerNoWalk: Set<string>;
  lowerKeep: Set<string>;
  upperUsed: Set<string>;
  upperNoWalk: Set<string>;
  upperKeep: Set<string>;
}

export interface ResolvedFloor {
  level: Level;
  /** The plan as it was resolved (an automatic floor's generated layout, ready to be made custom). */
  plan: FloorPlan;
  walls: Set<string>;
  /** Partition cells that join rooms without a full wall (walkable). */
  joins: Map<string, JoinStyle>;
  doors: Map<string, Door>;
  rooms: Room[];
  roomOf: Map<string, number>;
  up: ResolvedStair[];
  down: ResolvedStair[];
  /** Columns furniture can't use (stairs), and of those the ones you can't walk through. */
  used: Set<string>;
  noWalk: Set<string>;
  /** Columns that must stay free and reachable (in front of doors, stair ends). */
  keep: Set<string>;
  /** Cells just inside a doorway or opening in the outside walls. */
  entrances: Set<string>;
}

export interface ResolvedInterior {
  origin: [number, number];
  levels: Level[];
  floors: ResolvedFloor[];
}

export interface BuildingInfo {
  kind: 'house' | 'tower';
  origin: [number, number];
  /** House: floor count (levels above are attics). */
  floors: number;
  seed: number;
  /** Tower centre (world). */
  centre?: [number, number];
}

const RING: [number, number][] = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
];

const dirOf = (dx: number, dz: number): Side => (Math.abs(dx) >= Math.abs(dz) ? (dx >= 0 ? 'east' : 'west') : dz >= 0 ? 'south' : 'north');

/**
 * Work out the blocks of a staircase between two levels, or why it doesn't fit. `blocked(c, upper)`
 * says a column is taken (walls, other stairs).
 */
export function fitStair(
  spec: StairSpec,
  lower: Level,
  upper: Level,
  space: Space,
  blocked: (c: string, upper: boolean) => boolean,
  partition: (c: string) => boolean = () => false,
  /** Only walk onto straight stairs from the front (from the side you'd have to jump). */
  frontOnly = false,
): ResolvedStair | string {
  const y0 = lower.y;
  const y1 = upper.y;
  const R = y1 - y0;
  const c0 = ck(spec.x, spec.z);
  const r: ResolvedStair = {
    spec,
    steps: [],
    ladders: [],
    posts: [],
    rails: [],
    holes: [],
    lowerUsed: new Set(),
    lowerNoWalk: new Set(),
    lowerKeep: new Set(),
    upperUsed: new Set(),
    upperNoWalk: new Set(),
    upperKeep: new Set(),
  };
  const lowOk = (c: string) => lower.cells.has(c) && (lower.head.get(c) ?? 0) >= R - 1 && !blocked(c, false);
  const upOk = (c: string) => upper.cells.has(c) && !blocked(c, true);
  if (R < 3) return 'The floors are too close together';

  if (spec.kind === 'straight') {
    const d = spec.dir;
    const cells = Array.from({ length: R }, (_, i) => step(c0, d, i));
    if (!cells.every(lowOk)) return `Not enough room: stairs up to here need ${R} free blocks in a row`;
    // Open the ceiling over the top four steps: you're 1.8 tall and walk up between two steps.
    const lo = Math.max(0, R - 4);
    for (let i = lo; i < R; i++) if (!upOk(cells[i])) return 'The stairs would come up into a wall or outside the floor above';
    const perp: Side[] = [clockwise(d) as Side, counterClockwise(d) as Side];
    const approach = [step(c0, OPPOSITE[d] as Side), ...(frontOnly ? [] : perp.map((p) => step(c0, p)))].find((c) => lower.cells.has(c) && !blocked(c, false) && !cells.includes(c));
    if (!approach) return 'There is no space to walk onto the first step';
    const last = cells[R - 1];
    const landing = [step(last, d), ...perp.map((p) => step(last, p))].find((c) => upOk(c) && !cells.slice(lo).includes(c));
    if (!landing) return 'There is no space to step off at the top';
    cells.forEach((c, i) => {
      const [x, z] = unck(c);
      r.steps.push({ x, y: y0 + i, z, facing: d, top: false });
      if (i > 0) r.steps.push({ x, y: y0 + i - 1, z, facing: OPPOSITE[d] as Side, top: true });
      r.lowerUsed.add(c);
      if (i <= 2) r.lowerNoWalk.add(c);
    });
    for (let i = lo; i < R; i++) {
      const [x, z] = unck(cells[i]);
      r.holes.push([x, y1 - 1, z]);
      r.upperUsed.add(cells[i]);
      r.upperNoWalk.add(cells[i]);
    }
    // Railings all round the opening upstairs (corners too: fences don't join diagonally).
    const railAt = new Set<string>();
    for (let i = lo; i < R - 1; i++) {
      const [hx, hz] = unck(cells[i]);
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (dx || dz) railAt.add(ck(hx + dx, hz + dz));
    }
    for (let i = lo; i < R; i++) railAt.delete(cells[i]);
    for (const c of railAt) {
      if (!upper.cells.has(c) || c === landing || r.upperUsed.has(c) || blocked(c, true)) continue;
      const [x, z] = unck(c);
      r.rails.push([x, y1, z]);
      r.upperUsed.add(c);
      r.upperNoWalk.add(c);
    }
    r.lowerKeep.add(approach);
    r.upperKeep.add(landing);
    return r;
  }

  if (spec.kind === 'spiral') {
    if (R > 8) return 'Too tall between floors for a spiral (8 blocks at most)';
    const ring = RING.map(([dx, dz]) => ck(spec.x + dx, spec.z + dz));
    if (!lowOk(c0) || !ring.every(lowOk)) return 'A spiral staircase needs a free 3×3 area';
    const s = spec.start ?? 0;
    const at = (i: number) => ring[(((s + i) % 8) + 8) % 8];
    for (let i = Math.max(0, R - 4); i < R; i++) if (!upOk(at(i))) return 'The spiral would come up into a wall or outside the floor above';
    const landing = at(R);
    if (!upper.cells.has(landing)) return 'There is no space to step off at the top';
    for (let i = 0; i < R; i++) {
      const [x, z] = unck(at(i));
      const [px, pz] = unck(at(i - 1));
      r.steps.push({ x, y: y0 + i, z, facing: dirOf(x - px, z - pz), top: false });
      if (i <= 1) r.lowerNoWalk.add(at(i));
      if (i >= R - 4) {
        r.holes.push([x, y1 - 1, z]);
        r.upperUsed.add(at(i));
        r.upperNoWalk.add(at(i));
      }
    }
    for (let y = y0; y < y1 - 1; y++) r.posts.push([spec.x, y, spec.z]);
    r.lowerUsed.add(c0);
    r.lowerNoWalk.add(c0);
    for (const c of ring) r.lowerUsed.add(c);
    r.lowerKeep.add(at(-1));
    r.upperKeep.add(landing);
    return r;
  }

  // Ladder against a wall, or on a wooden post out in the room.
  const wd = spec.dir;
  const w = step(c0, wd);
  const [wx, wz] = unck(w);
  if (!lower.cells.has(c0) || blocked(c0, false)) return 'Ladders go on a free floor block';
  if (!upOk(c0)) return 'The ladder would come up into a wall or outside the floor above';
  let post = false;
  for (let y = y0; y < y1; y++) {
    if (space.isWall(wx, y, wz) || (y < y1 - 1 && partition(w))) continue;
    // No wall: a post from the floor to the ceiling to hang it on.
    if (lower.cells.has(w) && !blocked(w, false) && !partition(w) && (lower.head.get(w) ?? 0) >= R - 1 && space.isSolid(wx, y1 - 1, wz)) {
      post = true;
      break;
    }
    return 'Ladders need a solid wall behind them (not a window), or free floor for a post';
  }
  if (post) {
    for (let y = y0; y < y1 - 1; y++) r.posts.push([wx, y, wz]);
    r.lowerUsed.add(w);
    r.lowerNoWalk.add(w);
  }
  const face = OPPOSITE[wd] as Side;
  const [x, z] = unck(c0);
  for (let y = y0; y < y1; y++) r.ladders.push({ x, y, z, facing: face });
  if (space.isWall(wx, y1, wz)) r.ladders.push({ x, y: y1, z, facing: face });
  r.holes.push([x, y1 - 1, z]);
  const landing = [step(c0, face), step(c0, clockwise(wd) as Side), step(c0, counterClockwise(wd) as Side)].find((c) => upOk(c));
  if (!landing) return 'There is no space to step off at the top';
  r.lowerUsed.add(c0);
  r.lowerKeep.add(c0);
  r.upperUsed.add(c0);
  r.upperNoWalk.add(c0);
  r.upperKeep.add(landing);
  return r;
}

// ---- rooms ---------------------------------------------------------------------------------

/** Connected areas of a floor between partition walls and door cells. */
export function findRooms(level: Level, walls: Set<string>): { rooms: Room[]; roomOf: Map<string, number> } {
  const roomOf = new Map<string, number>();
  const rooms: Room[] = [];
  const sorted = [...level.cells].sort((a, b) => {
    const [ax, az] = unck(a);
    const [bx, bz] = unck(b);
    return az - bz || ax - bx;
  });
  for (const start of sorted) {
    if (walls.has(start) || roomOf.has(start)) continue;
    const id = rooms.length;
    const cells: string[] = [];
    const queue = [start];
    roomOf.set(start, id);
    while (queue.length) {
      const c = queue.pop()!;
      cells.push(c);
      for (const d of SIDES4) {
        const n = step(c, d);
        if (level.cells.has(n) && !walls.has(n) && !roomOf.has(n)) {
          roomOf.set(n, id);
          queue.push(n);
        }
      }
    }
    let sx = 0;
    let sz = 0;
    for (const c of cells) {
      const [x, z] = unck(c);
      sx += x;
      sz += z;
    }
    const mx = sx / cells.length;
    const mz = sz / cells.length;
    let best = cells[0];
    let bd = Infinity;
    for (const c of cells) {
      const [x, z] = unck(c);
      const d = (x - mx) ** 2 + (z - mz) ** 2;
      if (d < bd - 1e-9) {
        bd = d;
        best = c;
      }
    }
    rooms.push({ id, cells, set: new Set(cells), type: 'empty', auto: true, label: unck(best) });
  }
  return { rooms, roomOf };
}

function dims(cells: string[]): { w: number; d: number } {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const c of cells) {
    const [x, z] = unck(c);
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    z0 = Math.min(z0, z);
    z1 = Math.max(z1, z);
  }
  return { w: x1 - x0 + 1, d: z1 - z0 + 1 };
}

/** Pick room types for rooms without one, by building, floor and size. */
export function autoTypes(rooms: Room[], b: BuildingInfo, level: Level, levelCount: number, rnd: () => number, hall: Set<string>, arrival: Set<string> = new Set()): void {
  // Upstairs, the room the stairs come up into is a landing: a hall, or a sitting room if it's big.
  if (level.index > 0 && b.kind === 'house' && level.index < b.floors) {
    const r = rooms.find((rm) => rm.auto && rm.cells.some((c) => arrival.has(c)) && rooms.length > 1);
    if (r) {
      r.type = r.cells.length >= 40 ? (rnd() < 0.6 ? 'living' : 'library') : r.cells.length >= 14 ? 'hall' : 'hall';
      r.auto = false;
      autoTypes(rooms, b, level, levelCount, rnd, hall);
      r.auto = true;
      return;
    }
  }
  const todo = rooms.filter((r) => r.auto).sort((a, b2) => b2.cells.length - a.cells.length);
  const used = new Set(rooms.filter((r) => !r.auto).map((r) => r.type));
  const shuffle = <T>(a: T[]) => {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const attic = b.kind === 'house' && level.index >= b.floors;
  const single = b.kind === 'house' && b.floors === 1;
  const main = todo.filter((r) => {
    const { w, d } = dims(r.cells);
    return Math.min(w, d) > 2 && r.cells.length > 6 && !r.cells.some((c) => hall.has(c));
  });
  for (const r of todo) {
    if (main.includes(r)) continue;
    const { w, d } = dims(r.cells);
    r.type = r.cells.some((c) => hall.has(c)) || (Math.min(w, d) <= 2 && Math.max(w, d) >= 4) ? 'hall' : r.cells.length <= 6 ? 'storage' : 'hall';
  }
  let program: RoomType[];
  // Rooms the user named count too: one unnamed room next to a named kitchen is not the whole house.
  const n = main.length + rooms.filter((r) => !r.auto && r.cells.length > 6).length;
  let spare: RoomType[] = ['storage', 'study', 'bedroom'];
  if (b.kind === 'tower') {
    if (level.index === 0) program = shuffle(['storage', 'guard', 'workshop']);
    else if (level.index === levelCount - 1 && levelCount > 2) program = shuffle(['study', 'library', 'alchemy', 'bedroom']);
    else program = shuffle(['bedroom', 'library', 'alchemy', 'guard', 'study', 'storage']);
  } else if (attic) {
    program = [pick(['storage', 'storage', 'bedroom', 'bedroom', 'library', 'study']), 'storage'];
  } else if (single) {
    program = n <= 1 ? ['cottage'] : n === 2 ? ['kitchen', 'bedroom'] : ['living', 'kitchen', 'bedroom', ...shuffle(['storage', 'bath', 'study', 'dining'] as RoomType[])];
  } else if (level.index === 0) {
    program = n <= 1 ? [pick(['kitchen', 'living', 'dining'] as RoomType[])] : ['living', 'kitchen', ...shuffle(['dining', 'storage', 'workshop', 'study'] as RoomType[])];
    spare = ['dining', 'storage', 'workshop', 'study'];
  } else {
    program = n <= 1 ? [pick(['bedroom', 'bedroom', 'bedroom', 'library', 'study'] as RoomType[])] : ['bedroom', ...shuffle(['bedroom', 'study', 'bath', 'library', 'storage'] as RoomType[])];
  }
  program = program.filter((t) => t === 'bedroom' || !used.has(t));
  const leftovers = spare.filter((t) => !used.has(t) && !program.includes(t));
  main.forEach((r, i) => (r.type = program[i] ?? leftovers[i - program.length] ?? pick(spare)));
}

// ---- automatic layout ------------------------------------------------------------------------

interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/**
 * Split a floor into rooms with straight partition walls (a binary space partition), sometimes
 * with an entrance hall through the middle. Walls never cross stairs, end against windows or
 * block a doorway.
 */
export function autoWalls(level: Level, space: Space, rnd: () => number, avoid: Set<string>, entrances: Set<string>, kind: 'house' | 'tower', density: number): { walls: Set<string>; hall: Set<string>; lines: string[][] } {
  const walls = new Set<string>();
  const hall = new Set<string>();
  const lines: string[][] = [];
  const y = level.y;
  let b: Rect = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
  for (const c of level.cells) {
    const [x, z] = unck(c);
    b = { x0: Math.min(b.x0, x), z0: Math.min(b.z0, z), x1: Math.max(b.x1, x), z1: Math.max(b.z1, z) };
  }
  if (!Number.isFinite(b.x0)) return { walls, hall, lines };
  // Towers mostly keep one round room per floor.
  if (kind === 'tower' && (level.cells.size < 40 || rnd() < 0.6)) return { walls, hall, lines };
  const inLevel = (x: number, z: number) => level.cells.has(ck(x, z));
  // A wall end must meet a solid wall (or another partition), not a window or a door. Big floors
  // with windows everywhere settle for solid wall at floor level.
  let relaxed = false;
  const solidEnd = (x: number, z: number) => {
    if (walls.has(ck(x, z))) return true;
    if (inLevel(x, z)) return false;
    const h = relaxed ? 1 : Math.min(3, level.height);
    for (let dy = 0; dy < h; dy++) if (!space.isWall(x, y + dy, z)) return false;
    return true;
  };
  const line = (axis: 'x' | 'z', p: number, r: Rect): string[] | null => {
    const out: string[] = [];
    const [a0, a1] = axis === 'x' ? [r.z0, r.z1] : [r.x0, r.x1];
    let first: number | null = null;
    let last: number | null = null;
    for (let a = a0; a <= a1; a++) {
      const [x, z] = axis === 'x' ? [p, a] : [a, p];
      if (!inLevel(x, z) || walls.has(ck(x, z))) {
        if (first !== null && last === null) last = a - 1;
        continue;
      }
      if (last !== null) return null; // two separate pieces
      if (first === null) first = a;
      const c = ck(x, z);
      if (avoid.has(c)) return null;
      // Keep the cells in front of doors and openings free.
      if (entrances.has(c)) return null;
      out.push(c);
    }
    if (first === null || out.length < 2) return null;
    if (last === null) last = a1;
    const end = (a: number) => (axis === 'x' ? solidEnd(p, a) : solidEnd(a, p));
    if (!end(first - 1) || !end(last + 1)) return null;
    // Not right beside an existing partition (two walls side by side).
    for (const c of out) {
      const [x, z] = unck(c);
      const sides = axis === 'x' ? [ck(x - 1, z), ck(x + 1, z)] : [ck(x, z - 1), ck(x, z + 1)];
      if (sides.some((s) => walls.has(s))) return null;
    }
    return out;
  };
  const count = (r: Rect) => {
    let n = 0;
    for (let x = r.x0; x <= r.x1; x++) for (let z = r.z0; z <= r.z1; z++) if (inLevel(x, z) && !walls.has(ck(x, z))) n++;
    return n;
  };
  // Smaller rooms when the house is furnished densely.
  // Roomy rooms: fewer of them rather than small ones (every room at least 4 blocks across).
  const target = (26 + rnd() * 20) * (density < 0.5 ? 1.3 : density > 0.9 ? 0.85 : 1);
  const split = (r: Rect, depth: number) => {
    const area = count(r);
    if (area < 32 || depth > 4) return;
    if (area < target * 1.5 && rnd() < 0.7) return;
    const w = r.x1 - r.x0 + 1;
    const d = r.z1 - r.z0 + 1;
    const axes: ('x' | 'z')[] = w > d + 1 ? ['x', 'z'] : d > w + 1 ? ['z', 'x'] : rnd() < 0.5 ? ['x', 'z'] : ['z', 'x'];
    for (const axis of axes) {
      const [lo, hi] = axis === 'x' ? [r.x0, r.x1] : [r.z0, r.z1];
      const mid = (lo + hi) / 2;
      const cands: { p: number; s: number }[] = [];
      for (let p = lo + 4; p <= hi - 4; p++) cands.push({ p, s: -Math.abs(p - mid) / Math.max(1, hi - lo) + rnd() * 0.45 });
      cands.sort((a, b2) => b2.s - a.s);
      let options = cands.map(({ p }) => ({ p, cells: line(axis, p, r) })).filter((l) => l.cells);
      if (!options.length && area > target * 2) {
        relaxed = true;
        options = cands.map(({ p }) => ({ p, cells: line(axis, p, r) })).filter((l) => l.cells);
        relaxed = false;
      }
      for (const { p, cells } of options) {
        if (!cells) continue;
        for (const c of cells) walls.add(c);
        lines.push(cells);
        if (axis === 'x') {
          split({ ...r, x1: p - 1 }, depth + 1);
          split({ ...r, x0: p + 1 }, depth + 1);
        } else {
          split({ ...r, z1: p - 1 }, depth + 1);
          split({ ...r, z0: p + 1 }, depth + 1);
        }
        return;
      }
    }
  };
  // An entrance hall running in from the front door, with rooms either side.
  // (From a real door, not an opening into a joined building.)
  const front = [...entrances].find((c) =>
    SIDES4.some((d) => {
      const [x, z] = unck(step(c, d));
      return space.isDoor(x, level.y, z);
    }),
  );
  if (front && kind === 'house' && rnd() < 0.5) {
    const [ex, ez] = unck(front);
    const alongZ = ez === b.z0 || ez === b.z1; // the door is in a north/south wall: the hall runs along z
    const [lo, hi, e] = alongZ ? [b.x0, b.x1, ex] : [b.z0, b.z1, ez];
    for (const hw of [3, 2]) {
      const a = e - Math.floor((hw - 1) / 2) - 1;
      const c2 = a + hw + 1;
      if (a - lo < 4 || hi - c2 < 4) continue;
      const axis = alongZ ? 'x' : 'z';
      const l1 = line(axis, a, b);
      const l2 = l1 && line(axis, c2, b);
      if (!l1 || !l2) continue;
      for (const c of [...l1, ...l2]) walls.add(c);
      lines.push(l1, l2);
      for (let p = a + 1; p < c2; p++) {
        for (let q = alongZ ? b.z0 : b.x0; q <= (alongZ ? b.z1 : b.x1); q++) {
          const [x, z] = alongZ ? [p, q] : [q, p];
          if (inLevel(x, z)) hall.add(ck(x, z));
        }
      }
      if (alongZ) {
        split({ ...b, x1: a - 1 }, 1);
        split({ ...b, x0: c2 + 1 }, 1);
      } else {
        split({ ...b, z1: a - 1 }, 1);
        split({ ...b, z0: c2 + 1 }, 1);
      }
      return { walls, hall, lines };
    }
  }
  split(b, 0);
  return { walls, hall, lines };
}

// ---- doors -----------------------------------------------------------------------------------

/** A door in a partition wall: the two rooms it joins, or null if it doesn't sit in a straight wall. */
function doorSides(c: string, roomOf: Map<string, number>): { facing: Side; a: number; b: number } | null {
  for (const d of ['south', 'east'] as Side[]) {
    const fa = step(c, d);
    const fb = step(c, OPPOSITE[d] as Side);
    const ra = roomOf.get(fa);
    const rb = roomOf.get(fb);
    if (ra === undefined || rb === undefined) continue;
    const p = clockwise(d) as Side;
    const s1 = step(c, p);
    const s2 = step(c, OPPOSITE[p] as Side);
    if (roomOf.has(s1) || roomOf.has(s2)) continue;
    return { facing: d, a: ra, b: rb };
  }
  return null;
}

/** An outside door: a solid wall cell next to the floor with the outdoors behind it. */
export function exteriorDoor(c: string, level: Level, space: Space): Side | null {
  if (level.cells.has(c)) return null;
  const [x, z] = unck(c);
  if (!space.isSolid(x, level.y, z) || !space.isSolid(x, level.y + 1, z) || space.isOpening(x, level.y, z)) return null;
  for (const d of SIDES4) {
    const inside = step(c, d);
    const outside = step(c, OPPOSITE[d] as Side);
    const [ox, oz] = unck(outside);
    if (level.cells.has(inside) && !level.cells.has(outside) && !space.isRoom(ox, level.y, oz)) return d;
  }
  return null;
}

/** Make sure every room can be reached: add doors where rooms are cut off. */
function connect(f: ResolvedFloor, roots: Set<number>, rnd: () => number, auto: boolean): void {
  const parent = f.rooms.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a: number, b: number) => {
    parent[find(a)] = find(b);
  };
  for (const [c, d] of f.doors) {
    if (d.exterior) continue;
    const s = doorSides(c, f.roomOf);
    if (s) union(s.a, s.b);
  }
  for (const c of f.joins.keys()) {
    const s = doorSides(c, f.roomOf);
    if (s) union(s.a, s.b);
  }
  // Candidate door cells between each pair of rooms.
  const cands = new Map<string, { c: string; facing: Side; a: number; b: number }[]>();
  for (const c of f.walls) {
    if (f.doors.has(c) || f.joins.has(c)) continue;
    const s = doorSides(c, f.roomOf);
    if (!s || s.a === s.b) continue;
    // Both sides must be walkable, and no two doors side by side.
    if (f.noWalk.has(step(c, s.facing)) || f.noWalk.has(step(c, OPPOSITE[s.facing] as Side))) continue;
    const p = clockwise(s.facing) as Side;
    if (f.doors.has(step(c, p)) || f.doors.has(step(c, OPPOSITE[p] as Side))) continue;
    const key = s.a < s.b ? `${s.a}|${s.b}` : `${s.b}|${s.a}`;
    let list = cands.get(key);
    if (!list) cands.set(key, (list = []));
    list.push({ c, ...s });
  }
  if (!f.rooms.length) return;
  if (!roots.size) roots.add(f.rooms.reduce((a, r) => (r.cells.length > f.rooms[a].cells.length ? r.id : a), 0));
  const reached = () => {
    const rs = new Set([...roots].map(find));
    return (i: number) => rs.has(find(i));
  };
  for (let guard = 0; guard < f.rooms.length * 2; guard++) {
    const ok = reached();
    if (f.rooms.every((r) => ok(r.id))) break;
    // The best door from a reached room into one that isn't.
    let best: { c: string; facing: Side; a: number; b: number } | null = null;
    let bestScore = -Infinity;
    for (const list of cands.values()) {
      const usable = list.filter((e) => {
        if (ok(e.a) === ok(e.b) || f.doors.has(e.c)) return false;
        const p = clockwise(e.facing) as Side;
        return !f.doors.has(step(e.c, p)) && !f.doors.has(step(e.c, OPPOSITE[p] as Side));
      });
      if (!usable.length) continue;
      // Prefer the middle of the shared wall.
      const mid = usable[Math.floor(usable.length / 2)];
      const [mx, mz] = unck(mid.c);
      for (const e of usable) {
        const [x, z] = unck(e.c);
        const s = -Math.hypot(x - mx, z - mz) + rnd() * 1.5;
        if (s > bestScore) {
          bestScore = s;
          best = e;
        }
      }
    }
    if (!best) {
      // Cut-off rooms that can't reach the others: join them to each other at least.
      const rest = f.rooms.find((r) => !ok(r.id));
      if (!rest) break;
      roots.add(rest.id);
      continue;
    }
    const [x, z] = unck(best.c);
    const roomA = f.rooms[best.a];
    const roomB = f.rooms[best.b];
    const hallish = roomA.type === 'hall' || roomB.type === 'hall';
    f.doors.set(best.c, { x, z, facing: best.facing, exterior: false, open: auto && rnd() < (hallish ? 0.45 : 0.25), user: false });
    union(best.a, best.b);
  }
}

// ---- resolving a whole building -------------------------------------------------------------------

const STAIR_ROOM_PREF: Partial<Record<RoomType, number>> = { hall: 3, living: 2, storage: 1.5, workshop: 1.5, guard: 1.5, dining: 1, kitchen: 0.6, cottage: 1, empty: 1, study: 0.5, library: 0.6 };

/** The automatic way up from a floor: straight stairs along a wall, a spiral (towers), or a ladder. */
function autoStair(
  f: ResolvedFloor,
  upper: Level,
  /** Cells upstairs that must stay clear (inside doorways). */
  upperKeep: Set<string>,
  space: Space,
  b: BuildingInfo,
  rnd: () => number,
  prev: ResolvedStair | undefined,
): ResolvedStair | null {
  const lower = f.level;
  const blocked = (c: string, up: boolean) => (up ? upperKeep.has(c) : f.walls.has(c) || f.used.has(c) || f.keep.has(c) || f.doors.has(c));
  const partition = (c: string) => f.walls.has(c) && !f.doors.has(c) && !f.joins.has(c);
  const [ox, oz] = b.origin;
  const local = (x: number, z: number): [number, number] => [x - ox, z - oz];
  const roomScore = (c: string) => {
    const r = f.roomOf.get(c);
    return r === undefined ? 0 : (STAIR_ROOM_PREF[f.rooms[r].type] ?? 0.2);
  };
  const toLocal = (s: StairSpec): StairSpec => {
    const [lx, lz] = local(s.x, s.z);
    return { ...s, x: lx, z: lz };
  };
  const tryFit = (s: StairSpec) => fitStair(s, lower, upper, space, blocked, partition, true);
  // Towers: a spiral round the centre, carrying on from the one below.
  if (b.kind === 'tower' && b.centre) {
    const cont = prev?.spec.kind === 'spiral';
    const start = cont ? (prev.spec.start ?? 0) + (lower.y - (prev.steps[0]?.y ?? lower.y)) : Math.floor(rnd() * 8);
    // Carrying on from the spiral below: its top end is where this one starts.
    const mine = new Set(cont ? [...prev.upperUsed, ...prev.upperKeep] : []);
    const spiralBlocked = (c: string, up: boolean) => (up ? upperKeep.has(c) : f.walls.has(c) || f.doors.has(c) || ((f.used.has(c) || f.keep.has(c)) && !mine.has(c)));
    const r = fitStair({ kind: 'spiral', x: b.centre[0], z: b.centre[1], dir: 'north', start: ((start % 8) + 8) % 8 }, lower, upper, space, spiralBlocked, partition);
    if (typeof r !== 'string') return { ...r, spec: toLocal(r.spec) };
  }
  const opts: { s: StairSpec; score: number }[] = [];
  const attic = b.kind === 'house' && upper.index >= b.floors;
  for (const c of lower.cells) {
    if (blocked(c, false)) continue;
    const [x, z] = unck(c);
    for (const d of SIDES4) {
      // Straight stairs hugging a wall.
      const p1 = clockwise(d) as Side;
      const p2 = counterClockwise(d) as Side;
      const R = upper.y - lower.y;
      const run = Array.from({ length: R }, (_, i) => step(c, d, i));
      const hug = (p: Side) => run.every((rc) => {
        const n = step(rc, p);
        const [nx, nz] = unck(n);
        return !lower.cells.has(n) ? space.isWall(nx, lower.y, nz) : partition(n);
      });
      if (hug(p1) || hug(p2)) opts.push({ s: { kind: 'straight', x, z, dir: d }, score: rnd() * 1.5 + roomScore(c) + (attic ? -1 : 0) });
      // Ladders on a wall, best in a corner; on a post if there's no other way.
      const wn = step(c, d);
      if (!lower.cells.has(wn)) {
        const corner = !lower.cells.has(step(c, p1)) || !lower.cells.has(step(c, p2));
        opts.push({ s: { kind: 'ladder', x, z, dir: d }, score: rnd() * 1.5 + roomScore(c) - 1.6 + (corner ? 0.6 : 0) + (attic ? 1.4 : 0) });
      } else if (!f.walls.has(wn)) opts.push({ s: { kind: 'ladder', x, z, dir: d }, score: rnd() + roomScore(c) - 4 });
    }
    if (b.kind === 'house' && rnd() < 0.08) opts.push({ s: { kind: 'spiral', x, z, dir: 'north', start: Math.floor(rnd() * 8) }, score: rnd() + roomScore(c) - 0.2 });
  }
  opts.sort((a, b2) => b2.score - a.score);
  // Best: stairs that leave every room (and the floor above) in one piece. Failing that, any.
  let fallback: ResolvedStair | null = null;
  for (const o of opts.slice(0, 400)) {
    const r = tryFit(o.s);
    if (typeof r === 'string') continue;
    if (!splits(r, f, upper, upperKeep)) return { ...r, spec: toLocal(r.spec) };
    fallback ??= { ...r, spec: toLocal(r.spec) };
  }
  return fallback;
}

/**
 * Would these stairs cut the room they stand in, or the floor above, in two (or wall off a doorway
 * or a stair end)?
 */
export function splits(r: ResolvedStair, f: ResolvedFloor, upper: Level, upperKeep: Set<string>): boolean {
  const room = f.roomOf.get([...r.lowerUsed][0]);
  const lowerCells = room === undefined ? [...f.level.cells] : f.rooms[room].cells;
  const lowerBlocked = (c: string) => f.noWalk.has(c) || r.lowerNoWalk.has(c);
  const lowerMust = [...f.keep, ...r.lowerKeep].filter((c) => lowerCells.includes(c));
  const upperBlocked = (c: string) => r.upperNoWalk.has(c);
  return !inOnePiece(lowerCells, lowerBlocked, lowerMust) || !inOnePiece([...upper.cells], upperBlocked, [...upperKeep, ...r.upperKeep].filter((c) => upper.cells.has(c)));
}

/** Joins grouped into runs of touching cells. */
export function joinLines(f: ResolvedFloor): string[][] {
  const seen = new Set<string>();
  const out: string[][] = [];
  for (const c of f.joins.keys()) {
    if (seen.has(c)) continue;
    const line: string[] = [];
    const q = [c];
    seen.add(c);
    while (q.length) {
      const x = q.pop()!;
      line.push(x);
      for (const d of SIDES4) {
        const n = step(x, d);
        if (f.joins.has(n) && !seen.has(n)) {
          seen.add(n);
          q.push(n);
        }
      }
    }
    line.sort();
    out.push(line);
  }
  return out;
}

function freeLanding(st: ResolvedStair, f: ResolvedFloor): void {
  const landing = [...st.upperKeep][0];
  const room = landing === undefined ? undefined : f.roomOf.get(landing);
  if (room === undefined) return;
  const cells = f.rooms[room].cells;
  const must = [...f.keep].filter((c) => f.rooms[room].set.has(c));
  const [lx, lz] = unck(landing);
  const rails = [...st.rails].sort((a, b) => Math.hypot(a[0] - lx, a[2] - lz) - Math.hypot(b[0] - lx, b[2] - lz));
  while (!inOnePiece(cells, (c) => f.noWalk.has(c), must) && rails.length) {
    const [x, , z] = rails.shift()!;
    const c = ck(x, z);
    st.rails = st.rails.filter((r) => r[0] !== x || r[2] !== z);
    f.noWalk.delete(c);
    f.used.delete(c);
  }
}

/** All free cells joined up, and every `must` cell free and joined (or, if blocked, next to them). */
function inOnePiece(cells: string[], blocked: (c: string) => boolean, must: string[]): boolean {
  const set = new Set(cells);
  const free = cells.filter((c) => !blocked(c));
  if (!free.length) return true;
  const seen = new Set([free[0]]);
  const q = [free[0]];
  while (q.length) {
    const c = q.pop()!;
    for (const d of SIDES4) {
      const n = step(c, d);
      if (set.has(n) && !seen.has(n) && !blocked(n)) {
        seen.add(n);
        q.push(n);
      }
    }
  }
  if (seen.size !== free.length) return false;
  return must.every((c) => seen.has(c) || (blocked(c) && SIDES4.some((d) => seen.has(step(c, d)))));
}

function applyStairToFloors(st: ResolvedStair, lowerF: ResolvedFloor, upperF: ResolvedFloor | undefined): void {
  lowerF.up.push(st);
  for (const c of st.lowerUsed) lowerF.used.add(c);
  for (const c of st.lowerNoWalk) lowerF.noWalk.add(c);
  for (const c of st.lowerKeep) lowerF.keep.add(c);
  if (!upperF) return;
  upperF.down.push(st);
  for (const c of st.upperUsed) upperF.used.add(c);
  for (const c of st.upperNoWalk) upperF.noWalk.add(c);
  for (const c of st.upperKeep) upperF.keep.add(c);
}

/** Seed for an automatic floor that has no plan yet. */
export function floorSeed(buildingSeed: number, index: number): number {
  return hash3(index, 17, 31, buildingSeed) % 1000000;
}

const DENSITY = { sparse: 0.4, cozy: 0.75, packed: 1 };

/** Resolve every floor of a building: walls, rooms, doors and stairs. */
export function resolveInterior(plan: InteriorPlan, b: BuildingInfo, space: Space, levels: Level[]): ResolvedInterior {
  const [ox, oz] = b.origin;
  const world = ([x, z]: [number, number]) => ck(x + ox, z + oz);
  const floors: ResolvedFloor[] = levels.map((level) => {
    const raw = plan.floors[level.index];
    const fp: FloorPlan = raw ? JSON.parse(JSON.stringify(raw)) : { mode: 'auto', seed: floorSeed(b.seed, level.index), walls: [], doors: [], rooms: [], stairs: [] };
    return { level, plan: fp, walls: new Set(), joins: new Map(), doors: new Map(), rooms: [], roomOf: new Map(), up: [], down: [], used: new Set(), noWalk: new Set(), keep: new Set(), entrances: new Set() };
  });
  // Doorways and openings in the outside walls.
  for (const f of floors) {
    const y = f.level.y;
    for (const c of f.level.cells) {
      for (const d of SIDES4) {
        const n = step(c, d);
        if (f.level.cells.has(n)) continue;
        const [x, z] = unck(n);
        if (space.isOpening(x, y, z) || (!space.isSolid(x, y, z) && !space.isRoom(x, y, z) && !space.isSolid(x, y + 1, z))) {
          f.entrances.add(c);
          f.keep.add(c);
        }
      }
    }
  }
  const density = DENSITY[plan.density] ?? 0.75;
  for (const f of floors) {
    const lvl = f.level;
    const fp = f.plan;
    const rnd = rng(fp.seed * 7 + 13);
    let hall = new Set<string>();
    let lines: string[][] = [];
    // Walls.
    if (fp.mode === 'auto') {
      const auto = autoWalls(lvl, space, rnd, new Set([...f.used, ...f.keep]), f.entrances, b.kind, density);
      f.walls = auto.walls;
      hall = auto.hall;
      lines = auto.lines;
    } else {
      for (const p of fp.walls) {
        const c = world(p);
        if (lvl.cells.has(c) && !f.used.has(c) && !f.keep.has(c)) f.walls.add(c);
      }
      for (const [x, z, style] of fp.joins ?? []) {
        const c = world([x, z]);
        if (f.walls.has(c)) f.joins.set(c, style);
      }
    }
    // Doors the user placed (or kept from a resolved automatic layout).
    const userDoors = fp.mode === 'custom' ? [...fp.doors.map((p) => [p, false] as const), ...(fp.arches ?? []).map((p) => [p, true] as const)] : [];
    for (const [p, open] of userDoors) {
      const c = world(p);
      const [x, z] = unck(c);
      if (f.walls.has(c)) f.doors.set(c, { x, z, facing: 'south', exterior: false, open, user: true });
      else {
        const inward = exteriorDoor(c, lvl, space);
        if (inward) {
          f.doors.set(c, { x, z, facing: inward, exterior: true, open: false, user: true });
          const inside = step(c, inward);
          f.entrances.add(inside);
          f.keep.add(inside);
        }
      }
    }
    // Rooms (door cells stay out of rooms: they join them).
    const found = findRooms(lvl, f.walls);
    f.rooms = found.rooms;
    f.roomOf = found.roomOf;
    for (const [c, d] of f.doors) {
      if (d.exterior) continue;
      const s = doorSides(c, f.roomOf);
      if (!s) f.doors.delete(c);
      else {
        d.facing = s.facing;
        f.keep.add(step(c, s.facing));
        f.keep.add(step(c, OPPOSITE[s.facing] as Side));
      }
    }
    // Railings round stair openings that would shut the landing off from the rest of its room
    // (a narrow room with the opening down the middle) come down, nearest the landing first.
    for (const st of f.down) freeLanding(st, f);
    // Room types: labels first, then automatic.
    // A label under a wall drawn later still names the room next to it.
    const roomNear = (c: string): number | undefined => {
      const r = f.roomOf.get(c);
      if (r !== undefined) return r;
      for (const d of SIDES4) {
        const n = f.roomOf.get(step(c, d));
        if (n !== undefined) return n;
      }
      return undefined;
    };
    for (const l of fp.mode === 'custom' ? fp.rooms : []) {
      const r = roomNear(world([l.x, l.z]));
      if (r !== undefined && f.rooms[r].auto) {
        f.rooms[r].type = l.type;
        f.rooms[r].auto = false;
      }
    }
    if (fp.bare) {
      for (const r of f.rooms) if (r.auto) r.type = 'empty';
    } else autoTypes(f.rooms, b, lvl, levels.length, rnd, hall, new Set(f.down.flatMap((s) => [...s.upperKeep, ...s.upperUsed])));
    // Now and then two rooms meet without a full wall: open plan, a beam overhead, or a wide arch
    // (never a washroom or a bedroom). They stay two rooms, with nothing between them to walk round.
    if (fp.mode === 'auto') {
      for (const line of lines) {
        const sides = new Set<number>();
        for (const c of line) for (const d of SIDES4) {
          const r = f.roomOf.get(step(c, d));
          if (r !== undefined) sides.add(r);
        }
        const types = [...sides].map((r) => f.rooms[r].type);
        if (sides.size < 2 || types.some((t) => t === 'bath' || t === 'bedroom' || t === 'storage') || rnd() > 0.3) continue;
        const hallish = types.includes('hall');
        const roll = rnd();
        const style: JoinStyle = lvl.height < 3 ? (roll < 0.5 ? 'open' : 'beam') : hallish ? (roll < 0.6 ? 'arch' : roll < 0.8 ? 'beam' : 'open') : roll < 0.35 ? 'open' : roll < 0.7 ? 'beam' : 'arch';
        for (const c of line) if (!f.doors.has(c)) f.joins.set(c, style);
      }
    }
    // Stairs up.
    const upper = floors[lvl.index + 1];
    if (upper) {
      if (fp.mode === 'custom') {
        for (const s of fp.stairs) {
          const ws: StairSpec = { ...s, x: s.x + ox, z: s.z + oz };
          const r = fitStair(ws, lvl, upper.level, space, (c, up) => (up ? upper.entrances.has(c) : f.used.has(c) || f.doors.has(c)), (c) => f.walls.has(c) && !f.doors.has(c) && !f.joins.has(c));
          if (typeof r === 'string') continue;
          r.spec = s;
          // Stairs win over walls the user painted across them.
          for (const c of [...r.lowerUsed, ...r.lowerKeep]) f.walls.delete(c);
          applyStairToFloors(r, f, upper);
        }
        // Walls removed for stairs change the rooms.
        const again = findRooms(lvl, f.walls);
        if (again.rooms.length !== f.rooms.length) {
          const types = new Map(f.rooms.map((r) => [r.cells[0], r]));
          f.rooms = again.rooms;
          f.roomOf = again.roomOf;
          for (const r of f.rooms) {
            const old = [...types.entries()].find(([c]) => r.set.has(c))?.[1];
            if (old) {
              r.type = old.type;
              r.auto = old.auto;
            }
          }
        }
      } else {
        const st = autoStair(f, upper.level, upper.keep, space, b, rnd, floors[lvl.index - 1]?.up[0]);
        if (st) applyStairToFloors(st, f, upper);
      }
    }
    // Doors so every room can be reached from one starting room: inside the front door (or where
    // the stairs come up). Every room must join up with it, so a back door never leaves the floor
    // in two halves that only meet outside.
    const roots = new Set<number>();
    const byDoor = [...f.entrances].filter((c) =>
      SIDES4.some((d) => {
        const [x, z] = unck(step(c, d));
        return space.isDoor(x, lvl.y, z);
      }),
    );
    const rootCells = lvl.index === 0 ? [...byDoor, ...f.entrances] : [...f.keep].filter((c) => f.down.some((s) => s.upperKeep.has(c)));
    for (const c of [...rootCells, ...f.up.flatMap((s) => [...s.lowerKeep])]) {
      const r = f.roomOf.get(c);
      if (r !== undefined) {
        roots.add(r);
        break;
      }
    }
    connect(f, roots, rnd, fp.mode === 'auto');
    // A clear way through the middle of every open join.
    for (const line of joinLines(f)) {
      const mid = line[Math.floor(line.length / 2)];
      for (const d of SIDES4) {
        const n = step(mid, d);
        if (f.roomOf.has(n)) f.keep.add(n);
      }
    }
    for (const [c, d] of f.doors) {
      if (d.exterior) continue;
      f.keep.add(step(c, d.facing));
      f.keep.add(step(c, OPPOSITE[d.facing] as Side));
    }
    // The resolved plan, in local coordinates (what "make custom" saves).
    const local = (c: string): [number, number] => {
      const [x, z] = unck(c);
      return [x - ox, z - oz];
    };
    f.plan = {
      mode: fp.mode,
      seed: fp.seed,
      walls: [...f.walls].map(local),
      doors: [...f.doors].filter(([, d]) => !d.open).map(([c]) => local(c)),
      arches: [...f.doors].filter(([, d]) => d.open).map(([c]) => local(c)),
      joins: [...f.joins].map(([c, s]) => [...local(c), s] as [number, number, JoinStyle]),
      rooms: f.rooms.filter((r) => !(fp.bare && r.auto)).map((r): RoomLabel => {
        const [lx, lz] = local(ck(r.label[0], r.label[1]));
        return { x: lx, z: lz, type: r.type };
      }),
      stairs: f.up.map((s) => s.spec),
      ...(fp.bare ? { bare: true } : {}),
    };
  }
  return { origin: b.origin, levels, floors };
}
