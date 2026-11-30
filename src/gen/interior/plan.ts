// Interior plans: what the user (or the generator) decided about a building's insides, stored on
// the shape so it moves with it. Coordinates are local to the building (house: its north-west
// corner, tower: its centre), so moving the building keeps its rooms.

import type { Side } from '../features';

export type RoomType =
  | 'living'
  | 'kitchen'
  | 'dining'
  | 'bedroom'
  | 'cottage'
  | 'library'
  | 'study'
  | 'workshop'
  | 'storage'
  | 'bath'
  | 'hall'
  | 'alchemy'
  | 'guard'
  | 'empty';

export interface RoomTypeInfo {
  id: RoomType;
  label: string;
  /** Tint used for the room in the floor plan view. */
  color: string;
  hint: string;
}

export const ROOM_TYPES: RoomTypeInfo[] = [
  { id: 'living', label: 'Living room', color: '#f0a64a', hint: 'Fireplace, sofa, armchairs, bookshelf and a rug' },
  { id: 'kitchen', label: 'Kitchen', color: '#ef6f5e', hint: 'Stove, counters, sink and a small table' },
  { id: 'dining', label: 'Dining room', color: '#e3884a', hint: 'A long table with chairs and a sideboard' },
  { id: 'bedroom', label: 'Bedroom', color: '#7aa2f7', hint: 'Bed, nightstand, wardrobe and a chest' },
  { id: 'cottage', label: 'Cottage room', color: '#c99a5b', hint: 'Everything in one room: bed, stove and table' },
  { id: 'library', label: 'Library', color: '#a77ce8', hint: 'Bookshelves on every wall and a reading corner' },
  { id: 'study', label: 'Study', color: '#8c86e0', hint: 'Desk, lectern, maps and books' },
  { id: 'workshop', label: 'Workshop', color: '#9aa6b2', hint: 'Anvil, grindstone, workbenches and supplies' },
  { id: 'storage', label: 'Storage', color: '#b58c5a', hint: 'Chests, barrels and hay' },
  { id: 'bath', label: 'Washroom', color: '#5ec4d8', hint: 'A cauldron tub, towels and plants' },
  { id: 'hall', label: 'Hall', color: '#d8c06a', hint: 'A runner rug, a bench and plants' },
  { id: 'alchemy', label: 'Alchemy lab', color: '#6fd39b', hint: 'Brewing stands, a cauldron and books' },
  { id: 'guard', label: 'Guard room', color: '#c86d6d', hint: 'Bunks, a table, barrels and a grindstone' },
  { id: 'empty', label: 'Empty', color: '#9a9a9a', hint: 'Nothing but a light' },
];

export const ROOM_INFO = Object.fromEntries(ROOM_TYPES.map((r) => [r.id, r])) as Record<RoomType, RoomTypeInfo>;

export type StairKind = 'straight' | 'ladder' | 'spiral';

/** How two rooms meet when it isn't a full wall. */
export type JoinStyle = 'open' | 'beam' | 'arch';
const JOINS_OK = new Set(['open', 'beam', 'arch']);

/** A way up from a floor to the one above, in local coordinates. */
export interface StairSpec {
  kind: StairKind;
  /** Straight: the first step. Ladder: its cell. Spiral: the central post. */
  x: number;
  z: number;
  /** Straight: the direction you climb. Ladder: the wall it hangs on. Spiral: unused. */
  dir: Side;
  /** Spiral: ring position (0–7, clockwise from north) of the first step. */
  start?: number;
}

export interface RoomLabel {
  x: number;
  z: number;
  type: RoomType;
}

export interface FloorPlan {
  /** `auto`: walls, doors, rooms and stairs come from the seed (and follow resizes). */
  mode: 'auto' | 'custom';
  /** Layout (auto) and furniture seed. */
  seed: number;
  /** Partition wall cells. */
  walls: [number, number][];
  /** Doors in partition walls or outside walls. */
  doors: [number, number][];
  /** Open doorways (no door leaf) in partition walls. */
  arches?: [number, number][];
  /** Partition cells that aren't a full wall: open plan, a ceiling beam, or a wide archway. */
  joins?: [number, number, JoinStyle][];
  /** Room types: the room containing each point gets that type. */
  rooms: RoomLabel[];
  /** Ways up to the next floor. */
  stairs: StairSpec[];
  /** Rooms without a label stay empty (a cleared floor) instead of getting a type automatically. */
  bare?: boolean;
}

export type Density = 'sparse' | 'cozy' | 'packed';

export interface InteriorPlan {
  enabled: boolean;
  density: Density;
  /** By floor (0 = ground floor). Missing floors are automatic. */
  floors: (FloorPlan | null)[];
}

export function defaultInterior(): InteriorPlan {
  return { enabled: true, density: 'cozy', floors: [] };
}

const SIDES_OK = new Set(['north', 'south', 'east', 'west']);
const KINDS_OK = new Set<StairKind>(['straight', 'ladder', 'spiral']);
const ROOMS_OK = new Set(ROOM_TYPES.map((r) => r.id));
const int = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);

function cells(raw: unknown): [number, number][] {
  if (!Array.isArray(raw)) return [];
  const out: [number, number][] = [];
  for (const c of raw) {
    if (!Array.isArray(c)) continue;
    const x = int(c[0]);
    const z = int(c[1]);
    if (x !== null && z !== null) out.push([x, z]);
  }
  return out;
}

export function normalizeFloor(raw: unknown): FloorPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const stairs: StairSpec[] = [];
  for (const s of Array.isArray(r.stairs) ? r.stairs : []) {
    const x = int(s?.x);
    const z = int(s?.z);
    if (x === null || z === null || !KINDS_OK.has(s.kind)) continue;
    const st: StairSpec = { kind: s.kind, x, z, dir: SIDES_OK.has(s.dir) ? s.dir : 'north' };
    const start = int(s.start);
    if (start !== null) st.start = ((start % 8) + 8) % 8;
    stairs.push(st);
  }
  const rooms: RoomLabel[] = [];
  for (const l of Array.isArray(r.rooms) ? r.rooms : []) {
    const x = int(l?.x);
    const z = int(l?.z);
    if (x !== null && z !== null && ROOMS_OK.has(l.type)) rooms.push({ x, z, type: l.type });
  }
  const fp: FloorPlan = {
    mode: r.mode === 'custom' ? 'custom' : 'auto',
    seed: int(r.seed) ?? 1,
    walls: cells(r.walls),
    doors: cells(r.doors),
    arches: cells(r.arches),
    joins: (Array.isArray(r.joins) ? r.joins : [])
      .filter((j: unknown) => Array.isArray(j) && JOINS_OK.has(j[2]) && int(j[0]) !== null && int(j[1]) !== null)
      .map((j: [number, number, JoinStyle]) => [int(j[0])!, int(j[1])!, j[2]] as [number, number, JoinStyle]),
    rooms,
    stairs,
  };
  if (r.bare === true) fp.bare = true;
  return fp;
}

/** Validate an interior plan from a saved scene (anything missing becomes automatic). */
export function normalizeInterior(raw: unknown): InteriorPlan {
  const d = defaultInterior();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  return {
    enabled: r.enabled !== false,
    density: r.density === 'sparse' || r.density === 'packed' ? r.density : 'cozy',
    floors: Array.isArray(r.floors) ? r.floors.map(normalizeFloor) : [],
  };
}
