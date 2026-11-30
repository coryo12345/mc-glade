import { isAir } from '../core/blockstate';
import { type Palette, PRESET_PALETTES, RolePicker } from '../core/palette';
import { heuristicIsSolid, postProcess } from '../core/postprocess';
import { packKey, registry, unpackKey, VoxelWorld } from '../core/voxels';
import { type Fx, GenContext, type ShapeOutput } from './context';
import { genGarden } from './garden';
import { type Feature, generateFeature, isJettied } from './features';
import { genHouse, jettyBrackets, jettyParts } from './house';
import { genInterior, type InteriorOutput } from './interior';
import type { ResolvedInterior } from './interior/layout';
import { Space } from './interior/space';
import { hashString } from '../core/rng';
import { genPath, genTree, genWall } from './nature';
import type { Shape } from './shapes';
import { genTower } from './tower';

export interface SceneData {
  version: 1;
  name: string;
  shapes: Shape[];
  /** Manual block edits keyed "x,y,z" → block state (minecraft:air erases). */
  edits: Record<string, string>;
}

export function emptyScene(): SceneData {
  return { version: 1, name: 'Untitled', shapes: [], edits: {} };
}

/** One block output of a shape. Features (and jettied upper floors) are separate parts that merge. */
export interface Part {
  /** "" for the shape itself, otherwise a suffix such as a feature id. */
  sub: string;
  /** The feature this part was generated from. */
  feature?: string;
  out: ShapeOutput;
}

export function generateParts(shape: Shape, palette: Palette): Part[] {
  const parts: Part[] = [];
  if (shape.kind === 'house' && isJettied(shape)) {
    for (const p of jettyParts(shape)) {
      const g = new GenContext(new RolePicker(palette, shape.seed));
      genHouse(p.shape, g, p.opts);
      if (p.sub === 'ground') jettyBrackets(g, shape);
      parts.push({ sub: p.sub, out: g.out });
    }
  } else parts.push({ sub: '', out: generateShape(shape, palette) });
  if (shape.kind === 'house' || shape.kind === 'tower') {
    for (const f of shape.features as Feature[]) {
      const out = generateFeature(shape, f, palette);
      if (out) parts.push({ sub: f.id, feature: f.id, out });
    }
  }
  return parts;
}

/** The shape's own blocks, without features. */
export function generateShape(shape: Shape, palette: Palette): ShapeOutput {
  const g = new GenContext(new RolePicker(palette, shape.seed));
  switch (shape.kind) {
    case 'house':
      genHouse(shape, g);
      break;
    case 'tower':
      genTower(shape, g);
      break;
    case 'wall':
      genWall(shape, g);
      break;
    case 'path':
      genPath(shape, g);
      break;
    case 'tree':
      genTree(shape, g);
      break;
    case 'garden':
      genGarden(shape, g);
      break;
  }
  return g.out;
}

export interface BuildResult {
  world: VoxelWorld;
  /** packed key → id of the shape that produced the block (absent for manual edits). */
  owner: Map<number, string>;
  /** Positions where a shape generated a block that a manual edit then replaced. */
  shadowed: Set<number>;
  /** Visual effects (chimney smoke, fireflies…) from all shapes. */
  fx: Fx[];
  /** packed key → id of the attached feature that produced the block. */
  feature: Map<number, string>;
  /** Roof (and chimney) cells, for cutaway views. */
  roof: Set<number>;
}

/**
 * A lower roof's edge (verge or eave) that ends up as a single row of stairs standing in front of
 * a neighbouring building's wall is removed, so the neighbour's wall shows cleanly behind the
 * joined roofs instead of a line of stairs stuck to it.
 */
function trimRoofEdges(
  world: VoxelWorld,
  owner: Map<number, string>,
  inside: Map<number, string | string[]>,
  roofs: { has(k: number): boolean },
  outs: { id: string; out: ShapeOutput }[],
  partShape: Map<string, string>,
  covered: Map<number, [number, string]>,
): void {
  const DX = packKey(1, 0, 0) - packKey(0, 0, 0);
  const DZ = packKey(0, 0, 1) - packKey(0, 0, 0);
  const buildings = new Set(outs.filter((o) => o.out.interior.size).map((o) => o.id));
  const shapeOf = (id: string) => partShape.get(id) ?? id;
  const outdoors = (c: number) => !world.blocks.has(c) && !inside.has(c);
  // Columns over each shape's rooms: roof cells there (or next to them) are never trimmed, only
  // overhang cells standing out past the building.
  const col = (k: number) => {
    const [x, , z] = unpackKey(k);
    return `${x},${z}`;
  };
  const roomCols = new Map<string, Set<string>>();
  for (const { id, out } of outs) {
    const s = shapeOf(id);
    let set = roomCols.get(s);
    if (!set) roomCols.set(s, (set = new Set()));
    for (const k of out.interior) set.add(col(k));
  }
  const overRooms = (k: number, s: string) => {
    const set = roomCols.get(s);
    if (!set) return false;
    const [x, , z] = unpackKey(k);
    return [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => set.has(`${x + a},${z + b}`));
  };
  const drop: number[] = [];
  for (const { id, out } of outs) {
    for (const k of out.roof) {
      if (owner.get(k) !== id || overRooms(k, shapeOf(id))) continue;
      // A roof stair always has air on its downhill side: only look sideways along it (a verge
      // sticking out past a neighbour's wall), never up or down the slope.
      const facing = /facing=(north|south|east|west)/.exec(registry.state(world.blocks.get(k)!))?.[1];
      const dirs = facing === 'east' || facing === 'west' ? [DZ, -DZ] : facing ? [DX, -DX] : [DX, -DX, DZ, -DZ];
      for (const d of dirs) {
        const back = owner.get(k - d);
        if (back === undefined || !buildings.has(back) || shapeOf(back) === shapeOf(id)) continue;
        if (roofs.has(k - d) || inside.has(k - d) || !outdoors(k + d)) continue;
        drop.push(k);
        break;
      }
    }
  }
  for (const k of drop) {
    const under = covered.get(k);
    if (under) {
      world.blocks.set(k, under[0]);
      owner.set(k, under[1]);
    } else {
      world.blocks.delete(k);
      owner.delete(k);
    }
  }
}

/**
 * A fingerprint of a building's surroundings: its cells and every block in and around them. An
 * interior is only rebuilt when this (or its plan) changes.
 */
function surroundings(world: VoxelWorld, region: Set<number>): string {
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  let h = 2166136261;
  for (const k of region) {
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
        h = Math.imul(h ^ ((world.blocks.get(k) ?? 0) * 2 + (region.has(k) ? 1 : 0)), 16777619);
        h ^= h >>> 13;
      }
    }
  }
  return `${x0},${y0},${z0},${x1},${y1},${z1},${region.size},${h >>> 0},${hashString(String(region.size))}`;
}

/** Composes shapes + manual edits into a world, caching per-shape generation. */
export class SceneBuilder {
  private cache = new Map<string, { key: string; parts: Part[] }>();
  /** Built interiors, by building, with the key of the plan and surroundings they were made for. */
  private interiors = new Map<string, { key: string; out: InteriorOutput }>();

  constructor(public isSolid?: (state: string) => boolean) {}

  /** The resolved floors and rooms of a building's interior (from the last build), if it has one. */
  interiorOf(id: string): ResolvedInterior | null {
    return this.interiors.get(id)?.out.resolved ?? null;
  }

  /** The free space inside a building (to check stairs before placing them). */
  interiorSpace(id: string): Space | null {
    return this.interiors.get(id)?.out.space ?? null;
  }

  build(scene: SceneData, palettes: Map<string, Palette>): BuildResult {
    const world = new VoxelWorld();
    const owner = new Map<number, string>();
    const live = new Set<string>();
    // Parts are composed under their own ids ("shape~sub") so they merge like separate buildings.
    const outs: { id: string; out: ShapeOutput }[] = [];
    const partShape = new Map<string, string>();
    const partFeature = new Map<string, string>();
    for (const shape of scene.shapes) {
      live.add(shape.id);
      const palette = palettes.get(shape.paletteId) ?? palettes.values().next().value ?? PRESET_PALETTES[0];
      // The shell doesn't depend on the interior plan (only on whether there is one), so editing
      // rooms doesn't regenerate the walls.
      const { interior, ...shell } = shape as Shape & { interior?: unknown };
      const furnished = !!(interior as { enabled?: boolean } | undefined)?.enabled;
      const key = JSON.stringify(shell) + '|' + furnished + '|' + JSON.stringify(palette);
      let entry = this.cache.get(shape.id);
      if (!entry || entry.key !== key) {
        entry = { key, parts: generateParts(shape, palette) };
        this.cache.set(shape.id, entry);
      }
      for (const p of entry.parts) {
        const id = p.sub ? `${shape.id}~${p.sub}` : shape.id;
        partShape.set(id, shape.id);
        if (p.feature) partFeature.set(id, p.feature);
        outs.push({ id, out: p.out });
      }
    }

    // Which buildings enclose each cell. A shape's blocks inside another building's interior
    // are dropped, so overlapping buildings merge: walls open up and roofs intersect.
    const inside = new Map<number, string | string[]>();
    for (const { id, out } of outs) {
      for (const k of out.interior) {
        const cur = inside.get(k);
        if (cur === undefined) inside.set(k, id);
        else if (typeof cur === 'string') {
          if (cur !== id) inside.set(k, [cur, id]);
        } else if (!cur.includes(id)) cur.push(id);
      }
    }
    const blocked = (k: number, id: string) => {
      const c = inside.get(k);
      return c !== undefined && (typeof c === 'string' ? c !== id : !c.includes(id));
    };

    // Building parts (anything with an interior): features never overwrite or clear these
    // unless they belong to their own building.
    const buildingParts = new Set(outs.filter((o) => o.out.interior.size).map((o) => o.id));
    const partOut = new Map(outs.map((o) => [o.id, o.out]));
    const foreignBuilding = (o: string | undefined, self: string) => o !== undefined && buildingParts.has(o) && (partShape.get(o) ?? o) !== (partShape.get(self) ?? self);
    // Blocks of another building that something replaced, so trimming can put them back.
    const covered = new Map<number, [number, string]>();
    for (const { id: shapeId, out } of outs) {
      const host = partFeature.has(shapeId) ? partShape.get(shapeId) : undefined;
      for (const [k, id] of out.soft) {
        if (!world.blocks.has(k) && !blocked(k, shapeId)) {
          world.blocks.set(k, id);
          owner.set(k, shapeId);
        }
      }
      for (const [k, id] of out.hard) {
        if (blocked(k, shapeId)) continue;
        if (host !== undefined) {
          const o = owner.get(k);
          if (o !== undefined && partShape.get(o) !== host && buildingParts.has(o) && !partOut.get(o)!.deco.has(k)) continue;
        }
        const prev = owner.get(k);
        // Decorations never replace another part's blocks.
        if (out.deco.has(k) && prev !== undefined && prev !== shapeId && world.blocks.has(k) && !partOut.get(prev)!.deco.has(k)) continue;
        // Where one building's roof meets another's wall, the wall wins (the roof dies into it). The
        // same goes for a feature's roof against its own building's walls (a lean-to or turret
        // roof never slices into the house).
        const otherPart = prev !== undefined && prev !== shapeId && buildingParts.has(prev) && (host !== undefined || foreignBuilding(prev, shapeId));
        const prevDeco = prev !== undefined && partOut.get(prev)!.deco.has(k);
        if (id !== 0 && out.roof.has(k) && otherPart && !partOut.get(prev!)!.roof.has(k) && !prevDeco) continue;
        if (prev !== undefined && foreignBuilding(prev, shapeId)) covered.set(k, [world.blocks.get(k)!, prev]);
        if (id === 0) {
          world.blocks.delete(k);
          owner.delete(k);
        } else {
          world.blocks.set(k, id);
          owner.set(k, shapeId);
        }
      }
    }
    for (const id of this.cache.keys()) if (!live.has(id)) this.cache.delete(id);
    // Is the block now at this cell part of its owner's roof?
    const roofs = { has: (k: number) => partOut.get(owner.get(k) ?? '')?.roof.has(k) ?? false };
    let opened: number[] = [];
    if (inside.size) {
      opened = this.openSharedWalls(world, owner, inside, roofs);
      trimRoofEdges(world, owner, inside, roofs, outs, partShape, covered);
    }
    const roof = new Set<number>();
    for (const k of world.blocks.keys()) if (roofs.has(k)) roof.add(k);

    // Interiors, worked out from the merged buildings as built: each cell inside belongs to the first
    // building (in scene order) that encloses it, attached features included. Buildings are done one
    // after another, each seeing the walls, doors and furniture of those before it.
    const order = new Map(scene.shapes.map((s, i) => [s.id, i]));
    const regions = new Map<string, Set<number>>();
    for (const [k, c] of inside) {
      let best: string | undefined;
      for (const id of typeof c === 'string' ? [c] : c) {
        const s = partShape.get(id) ?? id;
        if (best === undefined || order.get(s)! < order.get(best)!) best = s;
      }
      if (best === undefined) continue;
      let set = regions.get(best);
      if (!set) regions.set(best, (set = new Set()));
      set.add(k);
    }
    // Walls knocked through between joined parts are floor now: they belong to the building on
    // either side (the first one, for two buildings), so its rooms run through the opening.
    const regionAt = (k: number) => {
      for (const [id, set] of regions) if (set.has(k)) return id;
      return undefined;
    };
    const DXo = packKey(1, 0, 0) - packKey(0, 0, 0);
    const DZo = packKey(0, 0, 1) - packKey(0, 0, 0);
    let pending = opened.filter((k) => !world.blocks.has(k));
    for (let pass = 0; pass < 3 && pending.length; pass++) {
      const next: number[] = [];
      for (const k of pending) {
        const ids = [DXo, -DXo, DZo, -DZo].map((d) => regionAt(k + d)).filter((id): id is string => id !== undefined);
        if (!ids.length) {
          next.push(k);
          continue;
        }
        const best = ids.reduce((a, b) => (order.get(b)! < order.get(a)! ? b : a));
        regions.get(best)!.add(k);
      }
      pending = next;
    }
    const withInterior = new Set<string>();
    for (const shape of scene.shapes) {
      if (shape.kind !== 'house' && shape.kind !== 'tower') continue;
      const region = regions.get(shape.id);
      if (!region?.size) continue;
      withInterior.add(shape.id);
      const palette = palettes.get(shape.paletteId) ?? palettes.values().next().value ?? PRESET_PALETTES[0];
      const key = JSON.stringify([shape, palette]) + '|' + surroundings(world, region);
      let built = this.interiors.get(shape.id);
      if (!built || built.key !== key) {
        built = { key, out: genInterior(shape, new Space(world.blocks, region), palette) };
        this.interiors.set(shape.id, built);
      }
      const io = built.out;
      const mine = (k: number) => {
        const o = owner.get(k);
        return o !== undefined && (partShape.get(o) ?? o) === shape.id;
      };
      for (const k of io.cut) {
        if (mine(k)) {
          world.blocks.delete(k);
          owner.delete(k);
        }
      }
      for (const [k, id] of io.replace) {
        if (world.blocks.has(k) && !mine(k)) continue;
        world.blocks.set(k, id);
        owner.set(k, shape.id);
      }
      const place = (grp: [number, number][]) => {
        if (!grp.every(([k]) => !world.blocks.has(k) && region.has(k))) return;
        for (const [k, id] of grp) {
          world.blocks.set(k, id);
          owner.set(k, shape.id);
        }
      };
      for (const grp of io.groups) place(grp);
      for (const grp of io.furniture) place(grp);
    }
    for (const id of this.interiors.keys()) if (!withInterior.has(id)) this.interiors.delete(id);

    // Decorations that lost what held them up (a pot whose flower box gave way to another
    // building, a lantern whose post or beam did) are removed rather than left floating.
    const DY = packKey(0, 1, 0) - packKey(0, 0, 0);
    for (const { id, out } of outs) {
      for (const k of out.deco) {
        if (owner.get(k) !== id) continue;
        const st = registry.state(world.blocks.get(k)!);
        const hangs = st.includes('hanging=true');
        const needsSupport = hangs || /flower_pot|potted_|lantern|torch/.test(st);
        if (needsSupport && !world.blocks.has(hangs ? k + DY : k - DY)) {
          world.blocks.delete(k);
          owner.delete(k);
        }
      }
    }

    // Grouped decorations (a flower box and its pot): if any part was lost, remove the rest.
    for (const { id, out } of outs) {
      for (const grp of out.decoGroups) {
        if (grp.every((k) => owner.get(k) === id)) continue;
        for (const k of grp) {
          if (owner.get(k) === id) {
            world.blocks.delete(k);
            owner.delete(k);
          }
        }
      }
    }

    // Effects tied to a block (lit windows, chimney smoke) disappear with it.
    const fx: Fx[] = [];
    for (const { id, out } of outs) for (const f of out.fx) if (!('at' in f) || f.at === undefined || owner.get(f.at) === id) fx.push(f);

    // Report blocks by the shape they belong to (features select their building).
    const feature = new Map<number, string>();
    for (const [k, id] of owner) {
      const s = partShape.get(id);
      if (s !== undefined && s !== id) {
        owner.set(k, s);
        const f = partFeature.get(id);
        if (f) feature.set(k, f);
      }
    }

    const shadowed = new Set<number>();
    for (const [pos, state] of Object.entries(scene.edits ?? {})) {
      const [x, y, z] = pos.split(',').map(Number);
      if (![x, y, z].every(Number.isInteger) || typeof state !== 'string') continue;
      const k = packKey(x, y, z);
      if (owner.delete(k)) shadowed.add(k);
      feature.delete(k);
      if (isAir(state)) world.blocks.delete(k);
      else world.blocks.set(k, registry.id(state));
    }
    postProcess(world, { isSolid: this.isSolid });
    return { world, owner, shadowed, fx, feature, roof };
  }

  /**
   * Buildings that share a wall line, or stand wall to wall, are joined: wall cells (one or two
   * thick) with one building's interior on one side and another building's on the other are
   * removed, or patched with floor where floors meet on both sides. Roof cells, walls with a
   * floor or roof on only one side, and walls that touch open air sideways (where two round
   * towers meet) are left alone, so joining never punches a hole to the outside.
   */
  /** Returns the cells it emptied. */
  private openSharedWalls(world: VoxelWorld, owner: Map<number, string>, inside: Map<number, string | string[]>, roofs: { has(k: number): boolean }): number[] {
    const solid = (k: number) => {
      const id = world.blocks.get(k);
      return id !== undefined && (this.isSolid ?? heuristicIsSolid)(registry.state(id));
    };
    const ids = (k: number): string[] => {
      const c = inside.get(k)!;
      return typeof c === 'string' ? [c] : c;
    };
    const other = (a: string[], k: number) => inside.has(k) && ids(k).some((id) => !a.includes(id));
    const DX = packKey(1, 0, 0) - packKey(0, 0, 0);
    const DZ = packKey(0, 0, 1) - packKey(0, 0, 0);
    const outdoors = (c: number) => !inside.has(c) && !world.blocks.has(c);
    const exposed = (c: number, d: number) => {
      const p = d === DX || d === -DX ? DZ : DX;
      return outdoors(c + p) || outdoors(c - p);
    };
    const open = new Map<number, number>();
    for (const k of inside.keys()) {
      const a = ids(k);
      for (const d of [DX, -DX, DZ, -DZ]) {
        const n1 = k + d;
        if (inside.has(n1) || !owner.has(n1) || roofs.has(n1)) continue;
        const n2 = n1 + d;
        let far = -1;
        let thick = false;
        if (other(a, n2)) far = n2;
        else if (!inside.has(n2) && owner.has(n2) && !roofs.has(n2) && other(a, n2 + d)) {
          far = n2 + d;
          thick = true;
        }
        if (far < 0) continue;
        if (exposed(n1, d) || (thick && exposed(n2, d))) continue;
        // A floor (or roof fill) on one side only: keep the wall rather than leave a gap.
        const sa = solid(k);
        if (sa !== solid(far)) continue;
        const fill = sa ? k : -1;
        open.set(n1, fill);
        if (thick) open.set(n2, fill);
      }
    }
    const emptied: number[] = [];
    for (const [c, src] of open) {
      if (src >= 0) {
        world.blocks.set(c, world.blocks.get(src)!);
        owner.set(c, owner.get(src) ?? owner.get(c)!);
      } else {
        world.blocks.delete(c);
        owner.delete(c);
        emptied.push(c);
      }
    }
    return emptied;
  }
}
