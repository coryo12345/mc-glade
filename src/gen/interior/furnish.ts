// Furniture: each room type has a "program" of pieces (beds, counters, bookshelves, tables…) that
// are fitted against walls or in the middle of the room. Every piece is tried in several spots,
// best first, and only kept if every doorway, stair end and free floor cell of the room can still
// be reached, so rooms never end up blocked.

import { blockName, canonical, clockwise, OPPOSITE, withProps } from '../../core/blockstate';
import { type Palette, RolePicker } from '../../core/palette';
import { hash3 } from '../../core/rng';
import { hasAxis } from '../context';
import { POTTED } from '../decor';
import type { Side } from '../features';
import { type ResolvedFloor, type Room, rng, SIDES4, step } from './layout';
import type { Density } from './plan';
import { ck, type Space, unck } from './space';

export type Block = [number, number, number, string];

const mc = (n: string) => `minecraft:${n}`;
const WOODS = /(pale_oak|dark_oak|oak|spruce|birch|jungle|acacia|mangrove|cherry|bamboo|crimson|warped)/;
const COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
const CARPET_PAIRS: [string, string][] = [
  ['red', 'white'],
  ['blue', 'light_blue'],
  ['green', 'lime'],
  ['brown', 'orange'],
  ['purple', 'magenta'],
  ['cyan', 'white'],
  ['gray', 'light_gray'],
  ['yellow', 'orange'],
  ['pink', 'white'],
  ['black', 'gray'],
  ['red', 'yellow'],
  ['light_blue', 'white'],
];
const PLANTS = [...POTTED, mc('potted_bamboo'), mc('potted_cactus'), mc('potted_lily_of_the_valley'), mc('potted_spruce_sapling')];

/** Blocks for one building's interior, from its palette. */
export interface Kit {
  wood: string;
  planks: string;
  stairs: string;
  slab: string;
  trapdoor: string;
  fence: string;
  plate: string;
  door: string;
  light: string;
  stone: string;
  post: string;
  /** Ceiling beams between rooms. */
  beam: string;
  wall: (x: number, y: number, z: number) => string;
  carpets: (room: number) => [string, string];
}

export function makeKit(palette: Palette, seed: number): Kit {
  const first = (role: keyof Palette['roles']) => palette.roles[role]?.[0]?.block ?? '';
  const wood = [first('door'), first('floor'), first('trim'), first('roofStairs'), first('accent')].map((b) => WOODS.exec(blockName(b))?.[1]).find(Boolean) ?? 'spruce';
  const picker = new RolePicker(palette, seed);
  const pick = (role: keyof Palette['roles'], fb: string) => canonical(picker.pick(role, 0, 0, 0, fb));
  const door = pick('door', mc('oak_door'));
  const light = pick('light', mc('lantern'));
  const accent = pick('accent', mc(`${wood}_log`));
  const planks = mc(`${wood}_planks`);
  // Partitions: the wall blocks, or plain planks in some houses (and when the walls are glass).
  const wallFromPalette = hash3(seed, 3, 7, 11) % 3 !== 0 && !/glass/.test(first('wall'));
  const shift = hash3(seed, 1, 2, 3);
  return {
    wood,
    planks,
    stairs: mc(`${wood}_stairs`),
    slab: mc(`${wood}_slab`),
    trapdoor: mc(`${wood}_trapdoor`),
    fence: mc(`${wood}_fence`),
    plate: mc(`${wood}_pressure_plate`),
    door: /_door$/.test(blockName(door)) ? door : mc(`${wood}_door`),
    light: /lantern/.test(blockName(light)) ? light : mc('lantern'),
    stone: pick('foundation', mc('cobblestone')),
    post: hasAxis(accent) ? withProps(accent, { axis: 'y' }) : accent,
    beam: hasAxis(accent) ? accent : mc(`stripped_${wood === 'crimson' || wood === 'warped' ? `${wood}_stem` : wood === 'bamboo' ? 'bamboo_block' : `${wood}_log`}`),
    wall: (x, y, z) => (wallFromPalette ? canonical(picker.pick('wall', x, y, z, planks)) : planks),
    carpets: (room) => CARPET_PAIRS[(shift + room * 5) % CARPET_PAIRS.length],
  };
}

// ---- placing pieces ------------------------------------------------------------------------

/** Where a piece is being placed: u runs along the wall (to the right), v out into the room. */
interface Frame {
  at(u: number, v: number): string;
  /** Toward the wall, into the room, and to the right / left looking at the wall. */
  wall: Side;
  room: Side;
  right: Side;
  left: Side;
  /** Height free against the wall behind the piece (before a window or the ceiling). */
  height: number;
}

interface Builder extends Frame {
  put(u: number, v: number, dy: number, state: string): void;
  /** Only if the cell is free (chairs round a table). */
  opt(u: number, v: number, dy: number, state: string): boolean;
  /** A top where a small thing can stand (a pot, a candle). */
  surface(u: number, v: number, dy: number): void;
  /** Cells in front that must stay free (a chest's lid, a stove's front). */
  front(u: number, v: number): void;
  /** This spot doesn't work after all. */
  reject(): void;
  rnd: () => number;
}

interface Piece {
  /** Footprint: along the wall, into the room. */
  w: number;
  d: number;
  /** Height needed against the wall. */
  h?: number;
  /** Centre pieces stand free of the walls. */
  center?: boolean;
  tag?: string;
  /** Extra score for a spot. */
  score?: (f: Frame, rf: RoomFurnisher) => number;
  build(b: Builder): void;
}

const chairAt = (k: Kit, facing: Side) => withProps(k.stairs, { facing, half: 'bottom', shape: 'straight', waterlogged: 'false' });
const trap = (k: Kit, facing: Side, half: 'top' | 'bottom', open: boolean) =>
  withProps(k.trapdoor, { facing, half, open: String(open), powered: 'false', waterlogged: 'false' });

export class RoomFurnisher {
  readonly occ = new Set<string>();
  readonly tags = new Map<string, string>();
  readonly keep = new Set<string>();
  /** Highest block used in a column (dy), to keep lamps clear of tall furniture. */
  readonly top = new Map<string, number>();
  readonly blocks: Block[][] = [];
  private surfaces: { c: string; dy: number; group: number }[] = [];
  readonly rnd: () => number;
  readonly y: number;
  readonly cx: number;
  readonly cz: number;

  constructor(
    readonly f: ResolvedFloor,
    readonly room: Room,
    readonly space: Space,
    readonly kit: Kit,
    seed: number,
    readonly density: number,
  ) {
    this.rnd = rng(seed);
    this.y = f.level.y;
    for (const c of room.cells) if (f.keep.has(c)) this.keep.add(c);
    let sx = 0;
    let sz = 0;
    for (const c of room.cells) {
      const [x, z] = unck(c);
      sx += x;
      sz += z;
    }
    this.cx = sx / room.cells.length;
    this.cz = sz / room.cells.length;
  }

  head(c: string): number {
    return this.f.level.head.get(c) ?? 0;
  }

  /** Is there a wall (not a door or window) on side d of column c? */
  wallAt(c: string, d: Side): boolean {
    const n = step(c, d);
    if (this.room.set.has(n)) return false;
    if (this.f.doors.has(n) || this.f.joins.has(n)) return false;
    if (this.f.walls.has(n)) return true;
    if (this.f.level.cells.has(n)) return false;
    const [x, z] = unck(n);
    return this.space.isWall(x, this.y, z);
  }

  /** How tall furniture can be against side d of column c before a window or the ceiling. */
  clearAt(c: string, d: Side): number {
    const n = step(c, d);
    const h = this.head(c);
    if (this.f.walls.has(n)) return h;
    const [x, z] = unck(n);
    let dy = 0;
    while (dy < h && this.space.isWall(x, this.y + dy, z)) dy++;
    return dy;
  }

  private free(c: string): boolean {
    return this.room.set.has(c) && !this.occ.has(c) && !this.f.used.has(c) && !this.keep.has(c);
  }

  private walkable(c: string): boolean {
    return this.room.set.has(c) && !this.occ.has(c) && !this.f.noWalk.has(c);
  }

  /** Every walkable cell of the room joined up, and every cell that must stay reachable walkable. */
  connected(): boolean {
    const all = this.room.cells.filter((c) => this.walkable(c));
    if (!all.length) return true;
    const seen = new Set([all[0]]);
    const q = [all[0]];
    while (q.length) {
      const c = q.pop()!;
      for (const d of SIDES4) {
        const n = step(c, d);
        if (!seen.has(n) && this.walkable(n)) {
          seen.add(n);
          q.push(n);
        }
      }
    }
    if (seen.size !== all.length) return false;
    // Doorways and stair ends stay reachable (a stair end on the stairs themselves: from beside it).
    for (const c of this.keep) {
      if (this.walkable(c)) {
        if (!seen.has(c)) return false;
      } else if (this.occ.has(c) || !SIDES4.some((d) => seen.has(step(c, d)))) return false;
    }
    return true;
  }

  private frame(anchor: string, wall: Side, height: number): Frame {
    const right = clockwise(wall) as Side;
    const room = OPPOSITE[wall] as Side;
    return { at: (u, v) => step(step(anchor, right, u), room, v), wall, room, right, left: OPPOSITE[right] as Side, height };
  }

  /** Try a piece in its best spots; true if it was placed. */
  place(p: Piece): boolean {
    const spots: { fr: Frame; s: number }[] = [];
    const cells = this.room.cells;
    for (const c of cells) {
      for (const wall of SIDES4) {
        if (p.center) {
          const fr = this.frame(c, wall, this.head(c));
          let ok = true;
          for (let u = 0; u < p.w && ok; u++) {
            for (let v = 0; v < p.d && ok; v++) {
              const cc = fr.at(u, v);
              if (!this.free(cc)) ok = false;
              // Leave a gap to the walls when the room is big enough.
              else if (cells.length > 20 && SIDES4.some((d) => this.wallAt(cc, d))) ok = false;
            }
          }
          if (!ok) continue;
          const [mx, mz] = unck(fr.at((p.w - 1) / 2, (p.d - 1) / 2));
          const s = -Math.hypot(mx - this.cx, mz - this.cz) * 0.5 + this.rnd() * 1.2 + (p.score?.(fr, this) ?? 0);
          spots.push({ fr, s });
          continue;
        }
        if (!this.wallAt(c, wall)) continue;
        let height = Infinity;
        const fr0 = this.frame(c, wall, 0);
        let ok = true;
        for (let u = 0; u < p.w && ok; u++) {
          const back = fr0.at(u, 0);
          if (!this.wallAt(back, wall)) ok = false;
          else height = Math.min(height, this.clearAt(back, wall), this.head(back));
          for (let v = 0; v < p.d && ok; v++) if (!this.free(fr0.at(u, v))) ok = false;
        }
        if (!ok || height < (p.h ?? 1)) continue;
        const fr = this.frame(c, wall, height);
        // Corners and pieces of the same kind side by side look deliberate.
        const corner = this.wallAt(fr.at(0, 0), fr.left) || this.wallAt(fr.at(p.w - 1, 0), fr.right);
        let s = this.rnd() * 1.5 + (corner ? 0.4 : 0) + (p.score?.(fr, this) ?? 0);
        if (p.tag) for (let u = -1; u <= p.w; u++) if (this.tags.get(fr.at(u, 0)) === p.tag) s += 1.2;
        spots.push({ fr, s });
      }
    }
    spots.sort((a, b) => b.s - a.s);
    for (const { fr } of spots.slice(0, 40)) if (this.tryBuild(p, fr)) return true;
    return false;
  }

  private tryBuild(p: Piece, fr: Frame): boolean {
    const blocks: Block[] = [];
    const cells = new Set<string>();
    const fronts: string[] = [];
    const surfaces: { c: string; dy: number }[] = [];
    let bad = false;
    const add = (c: string, dy: number, state: string) => {
      if (dy >= this.head(c)) {
        bad = true;
        return;
      }
      const [x, z] = unck(c);
      blocks.push([x, this.y + dy, z, state]);
      cells.add(c);
    };
    const b: Builder = {
      ...fr,
      rnd: this.rnd,
      put: (u, v, dy, st) => add(fr.at(u, v), dy, st),
      opt: (u, v, dy, st) => {
        const c = fr.at(u, v);
        if (!this.free(c) || cells.has(c) || dy >= this.head(c)) return false;
        add(c, dy, st);
        return true;
      },
      surface: (u, v, dy) => surfaces.push({ c: fr.at(u, v), dy }),
      front: (u, v) => fronts.push(fr.at(u, v)),
      reject: () => {
        bad = true;
      },
    };
    p.build(b);
    if (bad || !blocks.length) return false;
    for (const c of cells) if (!this.free(c)) return false;
    for (const c of fronts) if (!this.room.set.has(c) || cells.has(c) || this.occ.has(c) || this.f.noWalk.has(c)) return false;
    for (const c of cells) this.occ.add(c);
    const newKeep = fronts.filter((c) => !this.keep.has(c));
    for (const c of newKeep) this.keep.add(c);
    if (!this.connected()) {
      for (const c of cells) this.occ.delete(c);
      for (const c of newKeep) this.keep.delete(c);
      return false;
    }
    for (const [x, y, z] of blocks) {
      const c = ck(x, z);
      this.top.set(c, Math.max(this.top.get(c) ?? -1, y - this.y));
      if (p.tag) this.tags.set(c, p.tag);
    }
    const group = this.blocks.length;
    this.blocks.push(blocks);
    for (const s of surfaces) this.surfaces.push({ ...s, group });
    return true;
  }

  chance(p: number): boolean {
    return this.rnd() < p * this.density;
  }

  pick<T>(a: T[]): T {
    return a[Math.floor(this.rnd() * a.length)];
  }

  /** Small things on tables, counters and nightstands. */
  dressSurfaces(items: string[], share: number): void {
    for (const s of this.surfaces) {
      if (this.rnd() > share * this.density) continue;
      if (s.dy >= this.head(s.c) - 1) continue;
      const [x, z] = unck(s.c);
      this.blocks[s.group].push([x, this.y + s.dy, z, this.pick(items)]);
      this.top.set(s.c, Math.max(this.top.get(s.c) ?? -1, s.dy));
    }
  }

  /** A rug on the largest free rectangle (carpets don't get in the way). */
  rug(style: 'rect' | 'border' | 'checker' | 'runner' | 'full', colors: [string, string]): void {
    const ok = (c: string) => this.room.set.has(c) && !this.occ.has(c) && !this.f.used.has(c);
    const cells = this.room.cells.filter(ok);
    if (cells.length < 4) return;
    const carpet = (c: string) => mc(`${c}_carpet`);
    const out: Block[] = [];
    if (style === 'full') {
      for (const c of cells) {
        const [x, z] = unck(c);
        out.push([x, this.y, z, carpet(colors[0])]);
      }
    } else {
      const best = largestRect(new Set(cells), style === 'runner');
      if (!best || best.w * best.d < (style === 'runner' ? 3 : 4)) return;
      for (let i = 0; i < best.w; i++) {
        for (let j = 0; j < best.d; j++) {
          const edge = i === 0 || j === 0 || i === best.w - 1 || j === best.d - 1;
          const col =
            style === 'border' && best.w >= 3 && best.d >= 3 ? (edge ? colors[1] : colors[0])
            : style === 'checker' ? colors[(i + j) % 2]
            : style === 'runner' ? (edge && Math.min(best.w, best.d) >= 3 ? colors[1] : colors[0])
            : colors[0];
          out.push([best.x + i, this.y, best.z + j, carpet(col)]);
        }
      }
    }
    if (out.length) this.blocks.push(out);
  }

  /** Lamps: hanging from the ceiling where there's headroom, otherwise standing in a corner. */
  lights(): void {
    const k = this.kit;
    const n = 1 + Math.floor(this.room.cells.length / 32);
    const spots = this.room.cells.filter((c) => {
      const h = this.head(c);
      const [x, z] = unck(c);
      return h >= 3 && (this.top.get(c) ?? -1) < h - 2 && !this.f.used.has(c) && this.space.isSolid(x, this.y + h, z);
    });
    const chosen: string[] = [];
    for (let i = 0; i < n && spots.length; i++) {
      let best = '';
      let bs = -Infinity;
      for (const c of spots) {
        const [x, z] = unck(c);
        // First the middle of the room, then as far as possible from the others.
        const s = chosen.length
          ? Math.min(...chosen.map((o) => {
              const [ox, oz] = unck(o);
              return Math.hypot(x - ox, z - oz);
            }))
          : -Math.hypot(x - this.cx, z - this.cz);
        if (s > bs) {
          bs = s;
          best = c;
        }
      }
      if (i > 0 && bs < 4) break;
      chosen.push(best);
    }
    if (chosen.length) {
      for (const c of chosen) {
        const [x, z] = unck(c);
        this.blocks.push([[x, this.y + this.head(c) - 1, z, withProps(k.light, { hanging: 'true', waterlogged: 'false' })]]);
      }
      return;
    }
    // Low rooms: a lantern on a surface, or standing in a corner.
    const lamp = withProps(k.light, { hanging: 'false', waterlogged: 'false' });
    const s = this.surfaces.find((sf) => sf.dy < this.head(sf.c) - 1 && (this.top.get(sf.c) ?? -1) < sf.dy);
    if (s) {
      const [x, z] = unck(s.c);
      this.blocks[s.group].push([x, this.y + s.dy, z, lamp]);
      this.top.set(s.c, s.dy);
      return;
    }
    this.place({ w: 1, d: 1, score: () => 0, build: (b) => b.put(0, 0, 0, lamp) });
  }
}

/** Largest axis-aligned rectangle of cells (a strip along the room for runners). */
function largestRect(cells: Set<string>, runner: boolean): { x: number; z: number; w: number; d: number } | null {
  let best: { x: number; z: number; w: number; d: number } | null = null;
  let bestScore = 0;
  for (const c of cells) {
    const [x0, z0] = unck(c);
    let maxW = Infinity;
    for (let d = 0; d < 20; d++) {
      let w = 0;
      while (w < maxW && w < 20 && cells.has(ck(x0 + w, z0 + d))) w++;
      if (w === 0) break;
      maxW = w;
      const area = w * (d + 1);
      // Runners: long and narrow; rugs: big and squarish.
      const s = runner ? Math.max(w, d + 1) * 2 - Math.min(w, d + 1) : area - Math.abs(w - (d + 1)) * 0.3;
      if (s > bestScore && (!runner || Math.min(w, d + 1) <= 2)) {
        bestScore = s;
        best = { x: x0, z: z0, w, d: d + 1 };
      }
    }
  }
  return best;
}

// ---- the furniture -------------------------------------------------------------------------------

/** Distance from the room's doors (beds and desks like the far side). */
const awayFromDoors = (fr: Frame, rf: RoomFurnisher) => {
  const [x, z] = unck(fr.at(0, 0));
  let m = Infinity;
  for (const c of rf.keep) {
    const [kx, kz] = unck(c);
    m = Math.min(m, Math.abs(kx - x) + Math.abs(kz - z));
  }
  return Number.isFinite(m) ? Math.min(m, 8) * 0.3 : 0;
};

function bed(color: string, double: boolean): Piece {
  return {
    w: double ? 2 : 1,
    d: 2,
    tag: 'bed',
    score: awayFromDoors,
    build: (b) => {
      for (let u = 0; u < (double ? 2 : 1); u++) {
        const st = (part: string) => mc(`${color}_bed[facing=${b.wall},occupied=false,part=${part}]`);
        b.put(u, 0, 0, st('head'));
        b.put(u, 1, 0, st('foot'));
      }
    },
  };
}

function nightstand(k: Kit, rf: RoomFurnisher): Piece {
  return {
    w: 1,
    d: 1,
    tag: 'bed',
    score: (fr) => (rf.tags.get(fr.at(-1, 0)) === 'bed' || rf.tags.get(fr.at(1, 0)) === 'bed' ? 3 : -2),
    build: (b) => {
      b.put(0, 0, 0, b.rnd() < 0.5 ? mc('barrel[facing=up,open=false]') : withProps(k.slab, { type: 'top', waterlogged: 'false' }));
      b.put(0, 0, 1, b.rnd() < 0.6 ? withProps(k.light, { hanging: 'false', waterlogged: 'false' }) : b.rnd() < 0.5 ? mc('candle[candles=2,lit=true,waterlogged=false]') : rf.pick(PLANTS));
    },
  };
}

function chest(rf: RoomFurnisher, double = false, near?: string): Piece {
  return {
    w: double ? 2 : 1,
    d: 1,
    tag: near ?? 'store',
    score: near ? (fr) => ([-1, 1].some((u) => rf.tags.get(fr.at(u, 0)) === near) ? 1.5 : 0) : undefined,
    build: (b) => {
      if (!double) b.put(0, 0, 0, mc(`chest[facing=${b.room},type=single,waterlogged=false]`));
      else {
        // A double chest's "left" half has its partner clockwise of where it faces.
        b.put(0, 0, 0, mc(`chest[facing=${b.room},type=right,waterlogged=false]`));
        b.put(1, 0, 0, mc(`chest[facing=${b.room},type=left,waterlogged=false]`));
      }
      for (let u = 0; u < (double ? 2 : 1); u++) b.front(u, 1);
    },
  };
}

function barrels(_rf?: RoomFurnisher): Piece {
  return {
    w: 1,
    d: 1,
    tag: 'store',
    build: (b) => {
      const n = b.height >= 2 && b.rnd() < 0.5 ? 2 : 1;
      for (let i = 0; i < n; i++) b.put(0, 0, i, b.rnd() < 0.7 ? mc('barrel[facing=up,open=false]') : b.rnd() < 0.5 ? mc('hay_block[axis=y]') : mc(`barrel[facing=${b.room},open=false]`));
      if (n === 1) b.surface(0, 0, 1);
    },
  };
}

function wardrobe(k: Kit): Piece {
  return {
    w: 1,
    d: 1,
    h: 2,
    build: (b) => {
      const style = b.rnd();
      if (style < 0.5) {
        b.put(0, 0, 0, mc(`barrel[facing=${b.room},open=false]`));
        b.put(0, 0, 1, mc(`barrel[facing=${b.room},open=false]`));
      } else {
        b.put(0, 0, 0, k.planks);
        b.put(0, 0, 1, k.planks);
        // Cupboard doors: trapdoors shut against the front.
        b.put(0, 1, 0, trap(k, b.room, 'bottom', true));
        b.put(0, 1, 1, trap(k, b.room, 'top', true));
      }
    },
  };
}

function bookshelves(width: number, maxH = 3): Piece {
  return {
    w: width,
    d: 1,
    h: 2,
    tag: 'books',
    build: (b) => {
      const h = Math.min(maxH, b.height - 1 >= 2 ? b.height - 1 : b.height);
      for (let u = 0; u < width; u++) for (let dy = 0; dy < h; dy++) b.put(u, 0, dy, mc('bookshelf'));
    },
  };
}

function desk(k: Kit, rf: RoomFurnisher, top?: string): Piece {
  return {
    w: 1,
    d: 2,
    score: awayFromDoors,
    build: (b) => {
      b.put(0, 0, 0, top ?? withProps(k.slab, { type: 'top', waterlogged: 'false' }));
      b.put(0, 1, 0, chairAt(k, b.room));
      if (!top) b.surface(0, 0, 1);
      void rf;
    },
  };
}

function lectern(): Piece {
  return { w: 1, d: 1, build: (b) => (b.put(0, 0, 0, mc(`lectern[facing=${b.room},has_book=true,powered=false]`)), b.front(0, 1)) };
}

function single(state: (b: Builder) => string, opts: { front?: boolean; tag?: string; surface?: boolean } = {}): Piece {
  return {
    w: 1,
    d: 1,
    tag: opts.tag,
    build: (b) => {
      b.put(0, 0, 0, state(b));
      if (opts.front) b.front(0, 1);
      if (opts.surface) b.surface(0, 0, 1);
    },
  };
}

function plant(rf: RoomFurnisher): Piece {
  return {
    w: 1,
    d: 1,
    score: (fr) => (rf.wallAt(fr.at(0, 0), fr.left) || rf.wallAt(fr.at(0, 0), fr.right) ? 1 : -0.5),
    build: (b) => b.put(0, 0, 0, b.rnd() < 0.25 ? mc('flowering_azalea') : rf.pick(PLANTS)),
  };
}

const COOKERS = (room: Side, rnd: () => number) => [mc(`furnace[facing=${room},lit=${rnd() < 0.3}]`), mc(`smoker[facing=${room},lit=${rnd() < 0.3}]`)];

function counter(k: Kit, rf: RoomFurnisher, width: number, kind: 'kitchen' | 'work' | 'alchemy' | 'bath'): Piece {
  return {
    w: width,
    d: 1,
    tag: kind,
    build: (b) => {
      let row: string[];
      const r = b.rnd;
      if (kind === 'kitchen') {
        row = [rf.pick(COOKERS(b.room, r)), mc('crafting_table'), mc('water_cauldron[level=3]'), mc('barrel[facing=up,open=false]'), mc('barrel[facing=up,open=false]'), k.planks, mc('composter[level=4]'), rf.pick(COOKERS(b.room, r))];
      } else if (kind === 'work') {
        row = [mc('crafting_table'), mc('smithing_table'), mc('fletching_table'), mc(`stonecutter[facing=${b.room}]`), mc(`loom[facing=${b.room}]`), mc(`blast_furnace[facing=${b.room},lit=false]`), mc('cartography_table'), mc('barrel[facing=up,open=false]')];
      } else if (kind === 'alchemy') {
        row = [mc('barrel[facing=up,open=false]'), mc('water_cauldron[level=3]'), mc('bookshelf'), mc('barrel[facing=up,open=false]'), mc('cauldron')];
      } else {
        row = [mc('water_cauldron[level=3]'), mc('water_cauldron[level=3]'), mc('barrel[facing=up,open=false]')];
      }
      const first = row[0];
      const rest = row.slice(1);
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        [rest[i], rest[j]] = [rest[j], rest[i]];
      }
      const items = kind === 'bath' ? row : [first, ...rest];
      // The stove (first item) goes at a random place along the counter.
      if (kind !== 'bath') {
        const at = Math.floor(r() * width);
        [items[0], items[at]] = [items[at], items[0]];
      }
      for (let u = 0; u < width; u++) {
        const st = items[u % items.length];
        b.put(u, 0, 0, st);
        b.front(u, 1);
        const n = blockName(st);
        if (kind === 'alchemy' && n.endsWith('barrel')) b.put(u, 0, 1, mc('brewing_stand[has_bottle_0=true,has_bottle_1=false,has_bottle_2=true]'));
        else if (/barrel|planks|crafting|smithing|fletching|cartography/.test(n)) b.surface(u, 0, 1);
      }
      // Shelves above the counter when there's a wall and the room is tall.
      if (kind === 'kitchen' && b.height >= 4 && r() < 0.6) for (let u = 0; u < width; u++) b.put(u, 0, 2, trap(k, b.room, 'top', false));
    },
  };
}

function fireplace(k: Kit): Piece {
  return {
    w: 3,
    d: 1,
    h: 3,
    tag: 'fire',
    build: (b) => {
      for (const u of [0, 2]) for (let dy = 0; dy < 3; dy++) b.put(u, 0, dy, k.stone);
      b.put(1, 0, 0, mc(`campfire[facing=${b.room},lit=true,signal_fire=false,waterlogged=false]`));
      b.put(1, 0, 2, k.stone);
      b.front(1, 1);
    },
  };
}

function sofa(k: Kit, seats: number): Piece {
  return {
    w: seats + 2,
    d: 1,
    tag: 'sofa',
    score: (_fr, rf) => ([...rf.tags.entries()].some(([, t]) => t === 'fire') ? 0.5 : 0),
    build: (b) => {
      b.put(0, 0, 0, trap(k, b.left, 'bottom', true));
      for (let u = 1; u <= seats; u++) b.put(u, 0, 0, chairAt(k, b.wall));
      b.put(seats + 1, 0, 0, trap(k, b.right, 'bottom', true));
    },
  };
}

function armchair(k: Kit): Piece {
  return { w: 1, d: 1, tag: 'sofa', build: (b) => b.put(0, 0, 0, chairAt(k, b.wall)) };
}

/** A table in the middle of the room with chairs round it. */
function table(k: Kit, rf: RoomFurnisher, w: number, d: number, cloth: string | null): Piece {
  return {
    w,
    d,
    center: true,
    tag: 'table',
    build: (b) => {
      const style = cloth ? 'cloth' : rf.pick(['slab', 'plate', 'slab']);
      for (let u = 0; u < w; u++) {
        for (let v = 0; v < d; v++) {
          if (style === 'slab') {
            b.put(u, v, 0, withProps(k.slab, { type: 'top', waterlogged: 'false' }));
            b.surface(u, v, 1);
          } else {
            b.put(u, v, 0, k.fence);
            b.put(u, v, 1, style === 'cloth' ? mc(`${cloth}_carpet`) : withProps(k.plate, { powered: 'false' }));
          }
        }
      }
      let chairs = 0;
      for (let u = 0; u < w; u++) {
        if (b.opt(u, -1, 0, chairAt(k, b.wall))) chairs++;
        if (b.opt(u, d, 0, chairAt(k, b.room))) chairs++;
      }
      if (w + d <= 4 || b.rnd() < 0.5) {
        for (let v = 0; v < d; v++) {
          if (b.opt(-1, v, 0, chairAt(k, b.left))) chairs++;
          if (b.opt(w, v, 0, chairAt(k, b.right))) chairs++;
        }
      }
      if (chairs === 0) b.reject();
    },
  };
}

function rugStyle(rf: RoomFurnisher): 'rect' | 'border' | 'checker' {
  return rf.pick(['rect', 'border', 'border', 'checker']);
}

// ---- room programs ----------------------------------------------------------------------------------

type Program = (rf: RoomFurnisher, k: Kit, colors: [string, string]) => void;

const repeat = (n: number, fn: () => boolean) => {
  for (let i = 0; i < n; i++) if (!fn()) break;
};

const PROGRAMS: Record<string, Program> = {
  bedroom: (rf, k, [c0, c1]) => {
    const area = rf.room.cells.length;
    const double = area >= 16 && rf.rnd() < 0.6;
    const color = rf.rnd() < 0.6 ? c0 : rf.pick(COLORS);
    if (!rf.place(bed(color, double)) && double) rf.place(bed(color, false));
    if (area >= 24 && !double && rf.chance(0.6)) rf.place(bed(rf.pick(COLORS), false));
    rf.place(nightstand(k, rf));
    if (rf.chance(0.6)) rf.place(nightstand(k, rf));
    rf.place(chest(rf, false, 'bed'));
    if (rf.chance(0.8)) rf.place(wardrobe(k));
    if (area >= 14 && rf.chance(0.6)) rf.place(desk(k, rf));
    if (rf.chance(0.7)) rf.place(plant(rf));
    if (rf.chance(0.5)) rf.place(bookshelves(rf.pick([1, 2])));
    rf.dressSurfaces([...PLANTS.slice(0, 4), mc('candle[candles=1,lit=true,waterlogged=false]')], 0.5);
    rf.rug(rf.pick(['rect', 'border', 'full']) as 'rect', [c0, c1]);
  },
  living: (rf, k, [c0, c1]) => {
    if (rf.chance(0.9)) rf.place(fireplace(k));
    if (!rf.place(sofa(k, rf.pick([2, 3])))) rf.place(sofa(k, 1));
    repeat(rf.chance(0.6) ? 2 : 1, () => rf.place(armchair(k)));
    rf.place(table(k, rf, 1, 1, rf.chance(0.5) ? c1 : null));
    if (rf.chance(0.8)) rf.place(bookshelves(rf.pick([2, 3])));
    repeat(rf.chance(0.6) ? 2 : 1, () => rf.place(plant(rf)));
    if (rf.chance(0.4)) rf.place(single(() => mc('jukebox[has_record=false]'), { surface: true }));
    rf.dressSurfaces([...PLANTS, mc('candle[candles=3,lit=true,waterlogged=false]')], 0.7);
    rf.rug(rugStyle(rf), [c0, c1]);
  },
  kitchen: (rf, k, [c0, c1]) => {
    const area = rf.room.cells.length;
    if (!rf.place(counter(k, rf, Math.min(5, Math.max(3, Math.floor(area / 6))), 'kitchen'))) rf.place(counter(k, rf, 2, 'kitchen'));
    if (rf.chance(0.6)) rf.place(counter(k, rf, 2, 'kitchen'));
    if (area >= 14) rf.place(table(k, rf, area >= 24 ? 2 : 1, 1, rf.chance(0.6) ? 'white' : null));
    repeat(rf.chance(0.7) ? 2 : 1, () => rf.place(barrels(rf)));
    if (rf.chance(0.5)) rf.place(plant(rf));
    rf.dressSurfaces([mc('cake[bites=0]'), ...PLANTS.slice(0, 3), mc('candle[candles=1,lit=true,waterlogged=false]')], 0.5);
    if (rf.chance(0.4)) rf.rug('rect', [c0, c1]);
  },
  dining: (rf, k, [c0, c1]) => {
    const area = rf.room.cells.length;
    const sizes: [number, number][] = area >= 30 ? [[4, 2], [3, 2], [3, 1]] : area >= 18 ? [[3, 2], [3, 1], [2, 1]] : [[2, 1], [1, 1]];
    for (const [w, d] of sizes) if (rf.place(table(k, rf, w, d, rf.chance(0.6) ? rf.pick(['white', c1]) : null))) break;
    rf.place(counter(k, rf, 2, 'kitchen'));
    repeat(2, () => rf.place(plant(rf)));
    if (rf.chance(0.6)) rf.place(single(() => mc('barrel[facing=up,open=false]'), { surface: true }));
    rf.dressSurfaces([mc('candle[candles=3,lit=true,waterlogged=false]'), ...PLANTS], 0.6);
    if (rf.chance(0.5)) rf.rug('border', [c0, c1]);
  },
  cottage: (rf, k, [c0, c1]) => {
    rf.place(bed(c0, false));
    rf.place(nightstand(k, rf));
    if (!rf.place(counter(k, rf, 3, 'kitchen'))) rf.place(counter(k, rf, 2, 'kitchen'));
    rf.place(table(k, rf, 1, 1, rf.chance(0.5) ? c1 : null));
    rf.place(chest(rf, false));
    if (rf.chance(0.7)) rf.place(plant(rf));
    if (rf.chance(0.5)) rf.place(barrels(rf));
    rf.dressSurfaces([...PLANTS, mc('cake[bites=0]')], 0.5);
    if (rf.chance(0.6)) rf.rug('rect', [c0, c1]);
  },
  library: (rf, k, [c0, c1]) => {
    repeat(12, () => rf.place(bookshelves(rf.pick([3, 2, 4]))) || rf.place(bookshelves(1)));
    rf.place(lectern());
    if (rf.room.cells.length >= 30 && rf.chance(0.5)) rf.place({ w: 1, d: 1, center: true, build: (b) => b.put(0, 0, 0, mc('enchanting_table')) });
    rf.place(table(k, rf, 1, 1, null));
    repeat(2, () => rf.place(armchair(k)));
    rf.dressSurfaces([mc('candle[candles=3,lit=true,waterlogged=false]'), ...PLANTS.slice(0, 2)], 0.8);
    rf.rug(rugStyle(rf), [c0, c1]);
  },
  study: (rf, k, [c0, c1]) => {
    rf.place(desk(k, rf));
    rf.place(bookshelves(rf.pick([2, 3])));
    if (rf.chance(0.8)) rf.place(lectern());
    if (rf.chance(0.6)) rf.place(single(() => mc('cartography_table'), { surface: true }));
    rf.place(chest(rf));
    if (rf.chance(0.6)) rf.place(armchair(k));
    rf.place(plant(rf));
    rf.dressSurfaces([mc('candle[candles=2,lit=true,waterlogged=false]'), ...PLANTS.slice(0, 3)], 0.6);
    if (rf.chance(0.6)) rf.rug('rect', [c0, c1]);
  },
  workshop: (rf, k) => {
    if (!rf.place(counter(k, rf, 4, 'work'))) rf.place(counter(k, rf, 2, 'work'));
    rf.place(single((b) => mc(`anvil[facing=${b.right}]`)));
    rf.place(single((b) => mc(`grindstone[face=floor,facing=${b.right}]`)));
    repeat(3, () => rf.place(barrels(rf)));
    rf.place(chest(rf, rf.chance(0.5)));
    if (rf.chance(0.5)) rf.place(single(() => mc('water_cauldron[level=3]')));
    rf.dressSurfaces([withProps(k.light, { hanging: 'false', waterlogged: 'false' })], 0.3);
  },
  storage: (rf, k) => {
    repeat(3, () => rf.place(chest(rf, true)) || rf.place(chest(rf)));
    repeat(4, () => rf.place(barrels(rf)));
    if (rf.chance(0.6)) repeat(2, () => rf.place(single(() => mc('hay_block[axis=y]'), { tag: 'store' })));
    if (rf.chance(0.5)) rf.place(single(() => mc('crafting_table'), { surface: true }));
    if (rf.chance(0.4)) rf.place(single(() => mc('composter[level=0]')));
    rf.dressSurfaces([withProps(k.light, { hanging: 'false', waterlogged: 'false' })], 0.2);
  },
  bath: (rf, k, [c0, c1]) => {
    if (!rf.place(counter(k, rf, 2, 'bath'))) rf.place(single(() => mc('water_cauldron[level=3]')));
    rf.place(single(() => mc('barrel[facing=up,open=false]'), { surface: true }));
    repeat(2, () => rf.place(plant(rf)));
    if (rf.chance(0.6)) rf.place(wardrobe(k));
    rf.dressSurfaces([mc('candle[candles=2,lit=true,waterlogged=false]'), ...PLANTS.slice(0, 2)], 0.7);
    rf.rug('checker', ['white', rf.pick([c0, c1, 'light_blue', 'cyan'])]);
  },
  hall: (rf, k, [c0, c1]) => {
    if (rf.chance(0.6)) rf.place(sofa(k, 2));
    repeat(rf.chance(0.6) ? 2 : 1, () => rf.place(plant(rf)));
    if (rf.chance(0.5)) rf.place(chest(rf));
    if (rf.chance(0.4)) rf.place(single(() => mc('barrel[facing=up,open=false]'), { surface: true }));
    rf.dressSurfaces(PLANTS, 0.6);
    rf.rug('runner', [c0, c1]);
  },
  alchemy: (rf, k, [c0, c1]) => {
    if (!rf.place(counter(k, rf, 3, 'alchemy'))) rf.place(counter(k, rf, 2, 'alchemy'));
    rf.place(single(() => mc('water_cauldron[level=3]')));
    repeat(2, () => rf.place(bookshelves(rf.pick([1, 2]))));
    rf.place(lectern());
    rf.place(chest(rf));
    if (rf.room.cells.length >= 25 && rf.chance(0.5)) rf.place({ w: 1, d: 1, center: true, build: (b) => b.put(0, 0, 0, mc('enchanting_table')) });
    rf.dressSurfaces([mc('candle[candles=4,lit=true,waterlogged=false]'), mc('purple_candle[candles=2,lit=true,waterlogged=false]')], 0.8);
    if (rf.chance(0.5)) rf.rug('checker', [c0, 'black']);
    void c1;
  },
  guard: (rf, k, [c0]) => {
    repeat(2, () => rf.place(bed(rf.pick(['red', 'gray', 'brown', c0]), false)));
    rf.place(table(k, rf, rf.room.cells.length >= 20 ? 2 : 1, 1, null));
    repeat(2, () => rf.place(barrels(rf)));
    rf.place(single((b) => mc(`grindstone[face=floor,facing=${b.right}]`)));
    rf.place(chest(rf, rf.chance(0.5)));
    if (rf.chance(0.5)) rf.place(single((b) => mc(`anvil[facing=${b.right}]`)));
    rf.dressSurfaces([withProps(k.light, { hanging: 'false', waterlogged: 'false' })], 0.4);
  },
  empty: () => {},
};

type Filler = (rf: RoomFurnisher, k: Kit) => Piece;
const FILLERS: Record<string, Filler[]> = {
  default: [(rf) => plant(rf), (rf) => barrels(rf), () => bookshelves(2)],
  bedroom: [(_rf, k) => armchair(k), (rf) => plant(rf), () => bookshelves(2), (rf) => chest(rf), (_rf, k) => wardrobe(k), (rf, k) => table(k, rf, 1, 1, null)],
  living: [(_rf, k) => armchair(k), (rf, k) => table(k, rf, 1, 1, null), (rf) => plant(rf), () => bookshelves(3), (_rf, k) => sofa(k, 2)],
  kitchen: [(rf) => barrels(rf), (rf, k) => counter(k, rf, 2, 'kitchen'), (rf) => plant(rf)],
  dining: [(rf) => plant(rf), (rf, k) => counter(k, rf, 2, 'kitchen'), (rf, k) => table(k, rf, 2, 1, null)],
  library: [() => bookshelves(3), (_rf, k) => armchair(k), (rf, k) => table(k, rf, 1, 1, null), () => lectern()],
  storage: [(rf) => chest(rf, true), (rf) => barrels(rf), (rf) => barrels(rf)],
  workshop: [(rf) => barrels(rf), (rf, k) => counter(k, rf, 2, 'work'), (rf) => chest(rf)],
  guard: [(rf, k) => table(k, rf, 1, 1, null), (rf) => barrels(rf), (rf) => chest(rf)],
};

const DENSITY: Record<Density, number> = { sparse: 0.45, cozy: 0.8, packed: 1.25 };

/** Furniture and lights for every room of a floor. */
export function furnishFloor(f: ResolvedFloor, space: Space, kit: Kit, density: Density): Block[][] {
  const out: Block[][] = [];
  const dens = DENSITY[density] ?? 0.8;
  for (const room of f.rooms) {
    if (room.cells.length < 2) continue;
    const rf = new RoomFurnisher(f, room, space, kit, f.plan.seed * 31 + room.id * 7919 + room.cells.length, dens);
    const program = PROGRAMS[room.type] ?? PROGRAMS.empty;
    program(rf, kit, kit.carpets(room.id + f.level.index * 3));
    // Big rooms get more of the small things, so they don't look empty.
    const extra = Math.floor((room.cells.length - 30) / 16);
    if (room.type !== 'empty' && room.type !== 'hall') {
      for (let i = 0; i < extra; i++) {
        const add = FILLERS[room.type] ?? FILLERS.default;
        rf.place(add[i % add.length](rf, kit));
      }
    }
    // Packed rooms get a second helping of their small pieces.
    if (density === 'packed' && room.type !== 'empty') {
      if (rf.chance(0.8)) rf.place(plant(rf));
      if (['storage', 'workshop', 'kitchen'].includes(room.type)) rf.place(barrels(rf));
    }
    rf.lights();
    out.push(...rf.blocks);
  }
  return out;
}
