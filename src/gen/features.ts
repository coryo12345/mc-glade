// Features: porches, balconies, dormers… attached to a house or tower wall.
//
// A feature is pure data stored on its host ({side, at, …}) so it moves and resizes with the
// building. Each one generates as its own *part* of the host: a separate block output with its
// own interior volume. Parts are composed with the same merge rules as overlapping buildings, so
// a bay window opens into the room behind it, a dormer cuts into the roof, and a turret rises out
// of the eaves without any feature having to know how the others work.

import { type Dir, dirFromVector, OPPOSITE, withProps } from '../core/blockstate';
import { type Palette, RolePicker } from '../core/palette';
import { type Bounds, unpackKey } from '../core/voxels';
import { GenContext, type ShapeOutput } from './context';
import { flowerAt, hanging, POTTED, standing, trapdoorFor } from './decor';
import { genHouse } from './house';
import type { HouseShape, ParamSpec, TowerShape } from './shapes';
import { diskCells, genTower, inDisk, ringCells } from './tower';

export type Side = 'north' | 'south' | 'east' | 'west';
export const SIDES: Side[] = ['north', 'east', 'south', 'west'];
export type FeatureKind = 'porch' | 'balcony' | 'bay' | 'dormer' | 'leanTo' | 'turret' | 'gallery';

export interface Feature {
  id: string;
  kind: FeatureKind;
  /** Wall the feature is attached to. */
  side: Side;
  /** Centre of the feature along the wall, counted from the wall's west / north corner. */
  at: number;
  width: number;
  depth: number;
  /** Floor it sits on (1 = ground floor). */
  level: number;
  /** Lean-to wall height, turret rise above the eaves, or gallery height above the base. */
  height: number;
  radius: number;
  railing: boolean;
  door: boolean;
  roof: 'cone' | 'crenellated' | 'flat';
  /** Turret: a flag on top. */
  flag: boolean;
}

type HostKind = 'house' | 'tower';
export type FeatureHost = HouseShape | TowerShape;

export interface FeatureKindInfo {
  id: FeatureKind;
  label: string;
  hint: string;
  hosts: HostKind[];
  params: ParamSpec[];
  defaults: Partial<Feature>;
}

const LEVEL = (min: number): ParamSpec => ({ key: 'level', label: 'On floor', type: 'int', min, max: 8 });

export const FEATURE_KINDS: FeatureKindInfo[] = [
  {
    id: 'porch',
    label: 'Porch',
    hint: 'A covered porch on the ground floor',
    hosts: ['house', 'tower'],
    params: [
      { key: 'width', label: 'Width', type: 'int', min: 2, max: 15 },
      { key: 'depth', label: 'Depth', type: 'int', min: 2, max: 5 },
      { key: 'railing', label: 'Railing', type: 'bool' },
    ],
    defaults: { width: 5, depth: 3, railing: true },
  },
  {
    id: 'balcony',
    label: 'Balcony',
    hint: 'A railed balcony with a door on an upper floor',
    hosts: ['house'],
    params: [{ key: 'width', label: 'Width', type: 'int', min: 2, max: 12 }, { key: 'depth', label: 'Depth', type: 'int', min: 1, max: 3 }, LEVEL(2)],
    defaults: { width: 3, depth: 1, level: 2 },
  },
  {
    id: 'bay',
    label: 'Bay window',
    hint: 'A glazed box that juts out of the wall and opens into the room',
    hosts: ['house', 'tower'],
    params: [{ key: 'width', label: 'Width', type: 'int', min: 3, max: 9 }, { key: 'depth', label: 'Depth', type: 'int', min: 2, max: 3 }, LEVEL(1)],
    defaults: { width: 3, depth: 2, level: 2 },
  },
  {
    id: 'dormer',
    label: 'Dormer',
    hint: 'A gabled window in the roof slope (gable and hip roofs)',
    hosts: ['house'],
    params: [{ key: 'width', label: 'Width', type: 'int', min: 3, max: 7 }],
    defaults: { width: 3 },
  },
  {
    id: 'leanTo',
    label: 'Lean-to',
    hint: 'A one-storey annex with a shed roof, joined to the room behind',
    hosts: ['house', 'tower'],
    params: [
      { key: 'width', label: 'Width', type: 'int', min: 3, max: 16 },
      { key: 'depth', label: 'Depth', type: 'int', min: 3, max: 10 },
      { key: 'height', label: 'Wall height', type: 'int', min: 3, max: 6 },
      { key: 'door', label: 'Door', type: 'bool' },
    ],
    defaults: { width: 6, depth: 4, height: 3, door: true },
  },
  {
    id: 'turret',
    label: 'Turret',
    hint: 'A round turret on the wall or corner, corbelled out on upper floors',
    hosts: ['house'],
    params: [
      { key: 'radius', label: 'Radius', type: 'int', min: 1, max: 4 },
      LEVEL(1),
      { key: 'height', label: 'Rise above eaves', type: 'int', min: 1, max: 16 },
      { key: 'roof', label: 'Roof', type: 'select', options: ['cone', 'crenellated', 'flat'] },
      { key: 'flag', label: 'Flag', type: 'bool' },
    ],
    defaults: { radius: 2, level: 2, height: 6, roof: 'cone', flag: true },
  },
  {
    id: 'gallery',
    label: 'Gallery',
    hint: 'A railed walkway around a tower, with a door out',
    hosts: ['tower'],
    params: [{ key: 'height', label: 'Height', type: 'int', min: 2, max: 46 }, { key: 'depth', label: 'Depth', type: 'int', min: 1, max: 2 }],
    defaults: { height: 8, depth: 1 },
  },
];

export const FEATURE_INFO = Object.fromEntries(FEATURE_KINDS.map((k) => [k.id, k])) as Record<FeatureKind, FeatureKindInfo>;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
let fid = 0;
const newFeatureId = () => `f${Date.now().toString(36)}${(++fid).toString(36)}`;

export function defaultFeature(kind: FeatureKind, over: Partial<Feature> = {}): Feature {
  return {
    id: newFeatureId(),
    kind,
    side: 'south',
    at: 0,
    width: 3,
    depth: 2,
    level: 1,
    height: 4,
    radius: 2,
    railing: true,
    door: true,
    roof: 'cone',
    flag: true,
    ...FEATURE_INFO[kind].defaults,
    ...over,
  };
}

/** Validate features loaded from storage or a file. */
export function normalizeFeatures(raw: unknown, host: HostKind): Feature[] {
  if (!Array.isArray(raw)) return [];
  const out: Feature[] = [];
  for (const f of raw) {
    if (!f || typeof f !== 'object' || !(f.kind in FEATURE_INFO) || !FEATURE_INFO[f.kind as FeatureKind].hosts.includes(host)) continue;
    const d = defaultFeature(f.kind);
    const merged = { ...d, ...f } as Feature;
    if (!SIDES.includes(merged.side)) merged.side = 'south';
    if (typeof merged.id !== 'string') merged.id = d.id;
    for (const k of ['at', 'width', 'depth', 'level', 'height', 'radius'] as const) if (!Number.isFinite(merged[k])) merged[k] = d[k];
    // Ids must be unique on a building (each feature becomes its own part).
    if (out.some((o) => o.id === merged.id)) merged.id = newFeatureId();
    out.push(merged);
  }
  return out;
}

// ---- Host geometry ------------------------------------------------------------------------------

interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

interface HouseHost {
  kind: 'house';
  s: HouseShape;
  base: Rect;
  /** Footprint of the upper floors and roof (one block larger with a jetty). */
  upper: Rect;
  by: number;
  fh: number;
  /** Ground storey height (the full floor height; a jettied house is one block taller, for its overhang floor). */
  gf: number;
  floors: number;
  yTop: number;
  jetty: boolean;
}

interface TowerHost {
  kind: 'tower';
  s: TowerShape;
  base: Rect;
  cx: number;
  cz: number;
  r: number;
  by: number;
  h: number;
}

type Host = HouseHost | TowerHost;

export function hostOf(s: FeatureHost): Host {
  if (s.kind === 'tower') {
    const r = clamp(s.radius, 1, 16);
    return { kind: 'tower', s, base: { x0: s.cx - r, x1: s.cx + r, z0: s.cz - r, z1: s.cz + r }, cx: s.cx, cz: s.cz, r, by: s.baseY, h: clamp(s.height, 3, 96) };
  }
  const base = { x0: Math.min(s.x0, s.x1), x1: Math.max(s.x0, s.x1), z0: Math.min(s.z0, s.z1), z1: Math.max(s.z0, s.z1) };
  const floors = clamp(s.floors, 1, 8);
  const fh = clamp(s.floorHeight, 3, 12);
  const jetty = isJettied(s);
  const gf = fh;
  const upper = jetty ? { x0: base.x0 - 1, x1: base.x1 + 1, z0: base.z0 - 1, z1: base.z1 + 1 } : base;
  const yTop = jetty ? s.baseY + gf + 1 + (floors - 1) * fh : s.baseY + floors * fh;
  return { kind: 'house', s, base, upper, by: s.baseY, fh, gf, floors, yTop, jetty };
}

export function isJettied(s: HouseShape): boolean {
  return !!s.jetty && clamp(s.floors, 1, 8) >= 2 && Math.abs(s.x1 - s.x0) >= 2 && Math.abs(s.z1 - s.z0) >= 2;
}

/** Floor and ceiling block heights of storey L (0 = ground). Rooms are the cells between. */
function storey(h: Host, L: number): { floor: number; ceil: number } {
  if (h.kind === 'tower') return { floor: L === 0 ? h.by - 1 : h.by + 6 * L - 1, ceil: h.by + 6 * (L + 1) - 1 };
  if (L === 0) return { floor: h.by - 1, ceil: h.by + h.gf };
  if (!h.jetty) return { floor: h.by + L * h.fh, ceil: h.by + (L + 1) * h.fh };
  const base = h.by + h.gf + 1;
  return { floor: L === 1 ? h.by + h.gf : base + (L - 1) * h.fh, ceil: base + L * h.fh };
}

function rectAt(h: Host, L: number): Rect {
  return h.kind === 'house' && L >= 1 ? h.upper : h.base;
}

function storeys(h: Host): number {
  return h.kind === 'house' ? h.floors : Math.max(1, Math.floor((h.h - 2) / 6));
}

/** A straight wall seen from outside: u runs along it, d points outward (d = 0 is the wall). */
interface Frame {
  side: Side;
  ox: number;
  oz: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  len: number;
}

function frameOf(r: Rect, side: Side): Frame {
  switch (side) {
    case 'north':
      return { side, ox: r.x0, oz: r.z0, tx: 1, tz: 0, nx: 0, nz: -1, len: r.x1 - r.x0 + 1 };
    case 'south':
      return { side, ox: r.x0, oz: r.z1, tx: 1, tz: 0, nx: 0, nz: 1, len: r.x1 - r.x0 + 1 };
    case 'west':
      return { side, ox: r.x0, oz: r.z0, tx: 0, tz: 1, nx: -1, nz: 0, len: r.z1 - r.z0 + 1 };
    case 'east':
      return { side, ox: r.x1, oz: r.z0, tx: 0, tz: 1, nx: 1, nz: 0, len: r.z1 - r.z0 + 1 };
  }
}

const P = (f: Frame, u: number, d: number): [number, number] => [f.ox + f.tx * u + f.nx * d, f.oz + f.tz * u + f.nz * d];
const along = (f: Frame, x: number, z: number) => (x - f.ox) * f.tx + (z - f.oz) * f.tz;
const out = (f: Frame, x: number, z: number) => (x - f.ox) * f.nx + (z - f.oz) * f.nz;

/** First cell (u) of a feature `w` wide centred at `at`, kept on the wall. */
function startOf(fr: Frame, at: number, w: number): number {
  return clamp(Math.round(at) - Math.floor((w - 1) / 2), 0, Math.max(0, fr.len - w));
}

function featureLevel(h: Host, f: Feature): number {
  const min = f.kind === 'balcony' ? 1 : 0;
  return clamp(Math.round(f.level) - 1, min, storeys(h) - 1);
}

/** Does the host's own footprint (walls included) cover this column? */
function hostHas(h: Host, x: number, z: number, r: Rect): boolean {
  if (h.kind === 'tower') return inDisk(x - h.cx, z - h.cz, h.r);
  return x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;
}

/** Roof slopes a dormer can sit on, with the rows from eave to ridge. */
function roofInfo(h: HouseHost): { sides: Side[]; rows: (side: Side) => number; o: number } | null {
  const s = h.s;
  if (s.roof !== 'gable' && s.roof !== 'hip') return null;
  const r = h.upper;
  const W = r.x1 - r.x0 + 1;
  const D = r.z1 - r.z0 + 1;
  const o = clamp(s.overhang, 0, 4);
  const ridgeRows = (len: number) => Math.floor((len - 1 + 2 * o) / 2);
  if (s.roof === 'hip') return { sides: SIDES, rows: () => ridgeRows(Math.min(W, D)), o };
  const axis = s.roofAxis === 'auto' ? (W >= D ? 'x' : 'z') : s.roofAxis;
  return axis === 'x' ? { sides: ['north', 'south'], rows: () => ridgeRows(D), o } : { sides: ['east', 'west'], rows: () => ridgeRows(W), o };
}

/** Why a feature can't go on this building, or null if it can. */
export function featureProblem(s: FeatureHost, kind: FeatureKind): string | null {
  const info = FEATURE_INFO[kind];
  if (!info.hosts.includes(s.kind)) return `${info.label}s go on ${info.hosts.join(' or ')}s`;
  const h = hostOf(s);
  if (h.kind === 'house') {
    if (kind === 'balcony' && h.floors < 2) return 'Balconies need a house with two or more floors';
    if (kind === 'dormer' && !roofInfo(h)) return 'Dormers need a gable or hip roof';
  }
  return null;
}

function validSides(h: Host, kind: FeatureKind): Side[] {
  if (kind === 'dormer' && h.kind === 'house') return roofInfo(h)?.sides ?? SIDES;
  return SIDES;
}

/** The frame a feature is laid out against. */
function featureFrame(h: Host, f: Feature): { fr: Frame; L: number; rect: Rect } {
  const L = f.kind === 'dormer' ? storeys(h) - 1 : f.kind === 'porch' || f.kind === 'leanTo' || f.kind === 'gallery' ? 0 : featureLevel(h, f);
  const rect = f.kind === 'dormer' && h.kind === 'house' ? h.upper : rectAt(h, L);
  return { fr: frameOf(rect, f.side), L, rect };
}

// ---- Placement ----------------------------------------------------------------------------------

/** Where a feature dropped at a clicked block should go: side, position and floor. */
export function placementAt(s: FeatureHost, kind: FeatureKind, hit: { x: number; y: number; z: number; normal: [number, number, number] }): Partial<Feature> {
  const h = hostOf(s);
  let L = 0;
  for (let i = 0; i < storeys(h); i++) if (hit.y > storey(h, i).floor) L = i;
  const rect = kind === 'dormer' && h.kind === 'house' ? h.upper : rectAt(h, L);
  const sides = validSides(h, kind);
  const n = hit.normal;
  const byNormal = n[1] === 0 ? (dirFromVector(n[0], n[2]) as Side) : null;
  let side = byNormal && sides.includes(byNormal) ? byNormal : sides[0];
  if (!byNormal || !sides.includes(byNormal)) {
    let best = -Infinity;
    for (const sd of sides) {
      const d = out(frameOf(rect, sd), hit.x, hit.z);
      if (d > best) [best, side] = [d, sd];
    }
  }
  const fr = frameOf(rect, side);
  const p: Partial<Feature> = { side, at: clamp(along(fr, hit.x, hit.z), 0, fr.len - 1) };
  const floors = storeys(h);
  if (kind === 'balcony') p.level = clamp(L + 1, 2, floors);
  if (kind === 'bay') p.level = L + 1;
  if (kind === 'turret') p.level = L === 0 && floors >= 2 ? 2 : L + 1;
  if (kind === 'gallery' && h.kind === 'tower') p.height = clamp(hit.y - h.by, 2, h.h - 3);
  return p;
}

/** Ground position of a feature's drag handle (just in front of it). */
export function featureAnchor(s: FeatureHost, f: Feature): [number, number] | null {
  const h = hostOf(s);
  const { fr } = featureFrame(h, f);
  if (f.kind === 'turret') return P(fr, clamp(Math.round(f.at), 0, fr.len - 1), clamp(f.radius, 1, 4) + 1);
  const w = f.kind === 'gallery' ? 1 : widthOf(f);
  const u = f.kind === 'gallery' ? Math.floor(fr.len / 2) : startOf(fr, f.at, w) + Math.floor((w - 1) / 2);
  const d = f.kind === 'dormer' ? 1 + (h.kind === 'house' ? clamp(h.s.overhang, 0, 4) : 0) : f.kind === 'gallery' ? clamp(f.depth, 1, 2) + 1 : clamp(f.depth, 1, 10) + 1;
  return P(fr, u, d);
}

function widthOf(f: Feature): number {
  const lim: Record<FeatureKind, [number, number]> = { porch: [2, 15], balcony: [2, 12], bay: [3, 9], dormer: [3, 7], leanTo: [3, 16], turret: [1, 9], gallery: [1, 1] };
  return clamp(Math.round(f.width), ...lim[f.kind]);
}

/** Move a feature to the wall nearest a ground point (used by its drag handle). */
export function slideFeature(s: FeatureHost, f: Feature, x: number, z: number): void {
  const h = hostOf(s);
  if (f.kind === 'gallery') {
    if (h.kind === 'tower') f.side = dirFromVector(x - h.cx, z - h.cz) as Side;
    return;
  }
  const { rect } = featureFrame(h, f);
  let best = -Infinity;
  for (const sd of validSides(h, f.kind)) {
    const fr = frameOf(rect, sd);
    // Prefer the wall the point is furthest in front of, measured from the wall's middle.
    const u = along(fr, x, z);
    const score = out(fr, x, z) - Math.max(0, -u, u - (fr.len - 1));
    if (score > best) {
      best = score;
      f.side = sd;
      f.at = clamp(u, 0, fr.len - 1);
    }
  }
}

// ---- Generation ---------------------------------------------------------------------------------

/** Blocks of one feature, or null when it can't be built on this host (e.g. a dormer on a flat roof). */
export function generateFeature(s: FeatureHost, f: Feature, palette: Palette): ShapeOutput | null {
  if (featureProblem(s, f.kind)) return null;
  const g = new GenContext(new RolePicker(palette, s.seed));
  const h = hostOf(s);
  g.span = h.kind === 'house' ? [h.by - 1, h.yTop] : [h.by - 1, h.by + h.h];
  const ok = (() => {
    switch (f.kind) {
      case 'porch':
        return porch(g, h, f);
      case 'balcony':
        return h.kind === 'house' && balcony(g, h, f);
      case 'bay':
        return bay(g, h, f);
      case 'dormer':
        return h.kind === 'house' && dormer(g, h, f);
      case 'leanTo':
        return leanTo(g, h, f);
      case 'turret':
        return h.kind === 'house' && turret(g, h, f);
      case 'gallery':
        return h.kind === 'tower' && gallery(g, h, f);
    }
  })();
  return ok ? g.out : null;
}

/** Bounding box of a feature's blocks (for the placement preview). */
export function featureBounds(s: FeatureHost, f: Feature, palette: Palette): Bounds | null {
  const o = generateFeature(s, f, palette);
  if (!o) return null;
  let b: Bounds | null = null;
  for (const k of [...o.hard.keys(), ...o.soft.keys()]) {
    if (o.hard.get(k) === 0) continue;
    const [x, y, z] = unpackKey(k);
    if (!b) b = { min: [x, y, z], max: [x, y, z] };
    else {
      b.min = [Math.min(b.min[0], x), Math.min(b.min[1], y), Math.min(b.min[2], z)];
      b.max = [Math.max(b.max[0], x), Math.max(b.max[1], y), Math.max(b.max[2], z)];
    }
  }
  return b;
}

const stairs = (g: GenContext, x: number, y: number, z: number, facing: Dir, half: 'top' | 'bottom' = 'bottom') =>
  withProps(g.role('roofStairs', x, y, z, 'minecraft:spruce_stairs'), { facing, half, waterlogged: 'false' });

const tDir = (fr: Frame, sign: number) => dirFromVector(fr.tx * sign, fr.tz * sign);

function doorAt(g: GenContext, x: number, y: number, z: number, side: Side): void {
  const door = g.role('door', x, y, z, 'minecraft:oak_door');
  const base = { facing: OPPOSITE[side], hinge: 'left', open: 'false', powered: 'false' };
  g.set(x, y, z, withProps(door, { ...base, half: 'lower' }));
  g.set(x, y + 1, z, withProps(door, { ...base, half: 'upper' }));
}

function porch(g: GenContext, h: Host, f: Feature): boolean {
  const { fr, rect } = featureFrame(h, f);
  const w = widthOf(f);
  const dp = clamp(Math.round(f.depth), 2, 5);
  const a = startOf(fr, f.at, w);
  const by = h.by;
  const ceil = h.kind === 'house' ? storey(h, 0).ceil : by + 4;
  // Stay below a jetty's brackets.
  const maxPeak = h.kind === 'house' && h.jetty ? ceil - 2 : ceil;
  const peak = Math.max(by + 2, Math.min(maxPeak, by + dp + 1));
  const yr = (d: number) => Math.max(by + 2, peak - (Math.max(d, 1) - 1));
  const toward = OPPOSITE[f.side];
  // Against a round tower the porch reaches back to meet the curved wall.
  const back = h.kind === 'tower' ? h.r : 0;
  const mid = a + Math.floor((w - 1) / 2);
  for (let u = a; u < a + w; u++) {
    for (let d = 1 - back; d <= dp; d++) {
      const [x, z] = P(fr, u, d);
      if (hostHas(h, x, z, rect)) continue;
      const edge = d === dp || u === a || u === a + w - 1;
      g.set(x, by - 1, z, g.role(edge ? 'trim' : 'floor', x, by - 1, z, 'minecraft:spruce_planks'));
      for (let y = by; y < yr(d); y++) g.clear(x, y, z);
      g.set(x, yr(d), z, stairs(g, x, yr(d), z, toward));
    }
  }
  // Posts at the front corners and every few blocks between.
  const posts = new Set<number>([a, a + w - 1]);
  for (let u = a + 4; u < a + w - 2; u += 4) posts.add(u);
  for (const u of posts) {
    const [x, z] = P(fr, u, dp);
    for (let y = by; y < yr(dp); y++) g.set(x, y, z, g.oriented('accent', x, y, z, 'minecraft:oak_log', 'y'));
  }
  if (f.railing) {
    const gap = new Set(w >= 4 && w % 2 === 0 ? [mid, mid + 1] : [mid]);
    for (let u = a; u < a + w; u++) {
      for (let d = 1; d <= dp; d++) {
        const front = d === dp;
        if (!front && u !== a && u !== a + w - 1) continue;
        if (front && (posts.has(u) || gap.has(u))) continue;
        const [x, z] = P(fr, u, d);
        g.set(x, by, z, g.role('fence', x, by, z, 'minecraft:oak_fence'));
      }
    }
  }
  // Thicken the roof: an upside-down stair under each row that steps down to the next one
  // (only where there's still headroom under it).
  for (let d = 1; d < dp; d++) {
    if (yr(d) - yr(d + 1) !== 1 || yr(d) - 1 < by + 2) continue;
    for (let u = a; u < a + w; u++) {
      if (posts.has(u) && d === dp) continue;
      const [x, z] = P(fr, u, d);
      if (!hostHas(h, x, z, rect)) g.set(x, yr(d) - 1, z, stairs(g, x, yr(d) - 1, z, f.side, 'top'));
    }
  }
  const ld = Math.ceil(dp / 2);
  const [lx, lz] = P(fr, mid, ld);
  const light = g.role('light', lx, yr(ld) - 1, lz, 'minecraft:lantern');
  if (/lantern/.test(light) && yr(ld) - 1 > by + 1) g.deco(lx, yr(ld) - 1, lz, hanging(light));
  return true;
}

function balcony(g: GenContext, h: HouseHost, f: Feature): boolean {
  if (h.floors < 2) return false;
  const { fr, L } = featureFrame(h, f);
  const w = widthOf(f);
  const dp = clamp(Math.round(f.depth), 1, 3);
  const a = startOf(fr, f.at, w);
  const y0 = storey(h, L).floor;
  const toward = OPPOSITE[f.side];
  for (let u = a; u < a + w; u++) {
    for (let d = 1; d <= dp; d++) {
      const [x, z] = P(fr, u, d);
      const edge = d === dp || u === a || u === a + w - 1;
      g.set(x, y0, z, g.role(edge ? 'trim' : 'floor', x, y0, z, 'minecraft:spruce_planks'));
      for (let y = y0 + 1; y <= y0 + 3; y++) g.clear(x, y, z);
      if (edge) g.set(x, y0 + 1, z, g.role('fence', x, y0 + 1, z, 'minecraft:oak_fence'));
    }
    // Brackets under the outer edge.
    if ((u - a) % 2 === 0 || u === a + w - 1) {
      const [x, z] = P(fr, u, 1);
      g.set(x, y0 - 1, z, stairs(g, x, y0 - 1, z, toward, 'top'));
    }
  }
  const [dx, dz] = P(fr, a + Math.floor((w - 1) / 2), 0);
  doorAt(g, dx, y0 + 1, dz, f.side);
  // No window left above the door.
  for (let y = y0 + 3; y < storey(h, L).ceil; y++) g.set(dx, y, dz, g.role('wall', dx, y, dz, 'minecraft:oak_planks'));
  // A lantern on the railing corner.
  const [lx, lz] = P(fr, a, dp);
  const light = g.role('light', lx, y0 + 2, lz, 'minecraft:lantern');
  if (h.s.details !== 'plain') g.deco(lx, y0 + 2, lz, standing(light));
  return true;
}

function bay(g: GenContext, h: Host, f: Feature): boolean {
  const { fr, L, rect } = featureFrame(h, f);
  const w = widthOf(f);
  const dp = clamp(Math.round(f.depth), 2, 3);
  const a = startOf(fr, f.at, w);
  const st = storey(h, L);
  const yb = st.floor + 1;
  const yt = st.ceil - 1;
  if (h.kind === 'tower' && yt >= h.by + h.h - 2) return false;
  const toward = OPPOSITE[f.side];
  const back = h.kind === 'tower' ? h.r : 0;
  const winLo = yt - yb >= 2 ? yb + 1 : yb;
  const winHi = yt - yb >= 2 ? yt - 1 : yt;
  for (let u = a; u < a + w; u++) {
    for (let d = 1 - back; d <= dp; d++) {
      const [x, z] = P(fr, u, d);
      if (hostHas(h, x, z, rect)) continue;
      const edgeU = u === a || u === a + w - 1;
      const front = d === dp;
      g.set(x, yb - 1, z, g.role(edgeU || front ? 'trim' : 'floor', x, yb - 1, z, 'minecraft:spruce_planks'));
      if (edgeU || front) {
        for (let y = yb; y <= yt; y++) {
          if (edgeU && front) g.set(x, y, z, g.oriented('accent', x, y, z, 'minecraft:oak_log', 'y'));
          else if (y >= winLo && y <= winHi) g.set(x, y, z, g.role('window', x, y, z, 'minecraft:glass_pane'));
          else g.set(x, y, z, g.role('wall', x, y, z, 'minecraft:oak_planks'));
        }
      } else {
        for (let y = yb - 1; y <= yt; y++) g.inside(x, y, z);
        for (let y = yb; y <= yt; y++) g.clear(x, y, z);
      }
      // A little hipped cap.
      const cap = front ? stairs(g, x, yt + 1, z, toward) : u === a ? stairs(g, x, yt + 1, z, tDir(fr, 1)) : u === a + w - 1 ? stairs(g, x, yt + 1, z, tDir(fr, -1)) : null;
      g.set(x, yt + 1, z, cap ?? g.role('roofBlock', x, yt + 1, z, 'minecraft:spruce_planks'));
    }
  }
  // Stepped corbels under a bay on an upper floor.
  if (L > 0) {
    // The first step starts one block in from the bay's front, so the corbel stays slim.
    for (let k = 0; k < dp - 1; k++) {
      const d = dp - 1 - k;
      for (let u = a; u < a + w; u++) {
        const [x, z] = P(fr, u, d);
        if (!hostHas(h, x, z, rect)) g.set(x, yb - 2 - k, z, stairs(g, x, yb - 2 - k, z, toward, 'top'));
        // Fill behind each step, so the corbel is solid rather than stairs touching at corners.
        for (let dd = 1; dd < d; dd++) {
          const [ix, iz] = P(fr, u, dd);
          if (!hostHas(h, ix, iz, rect)) g.set(ix, yb - 2 - k, iz, g.role('trim', ix, yb - 2 - k, iz, 'minecraft:spruce_planks'));
        }
      }
    }
  }
  return true;
}

function dormer(g: GenContext, h: HouseHost, f: Feature): boolean {
  const roof = roofInfo(h);
  if (!roof || !roof.sides.includes(f.side)) return false;
  const kr = roof.rows(f.side) - roof.o; // blocks from the wall line in to the ridge
  let w = widthOf(f);
  while (w >= 3 && kr < 2 + Math.floor((w - 1) / 2)) w -= 2;
  if (w < 3) return false;
  let half = Math.floor((w - 1) / 2);
  const fr = frameOf(h.upper, f.side);
  // Reach back until the dormer roof is buried in the main roof (the rest is hidden inside it).
  let dd = Math.min(kr, 3 + half);
  // On a hip roof the end slopes are lower than the side slopes: keep the dormer clear of them,
  // or the back of the dormer would stick out above the roof and leave a hole.
  let lo = 0;
  let hi = fr.len - w;
  if (h.s.roof === 'hip') {
    for (;;) {
      lo = dd;
      hi = fr.len - w - dd;
      if (hi >= lo || w <= 3) break;
      w -= 2;
      half = Math.floor((w - 1) / 2);
      dd = Math.min(kr, 3 + half);
    }
    if (hi < lo) return false;
  }
  const a = clamp(startOf(fr, f.at, w), lo, hi);
  const yb = h.yTop + 1;
  // Two rows of wall (sill + window) when there's room, one (just the window) on a shallow roof:
  // the dormer's peak must stay below the main ridge, or its roof would run over the top of the
  // ridge (and join a dormer on the other slope) instead of tucking under the main roof.
  const wallRows = Math.min(2, kr - 1 - half);
  if (wallRows < 1) return false;
  const y0 = yb + wallRows;
  // Height of the main roof's surface k blocks in from the wall line. Dormer roof blocks at or
  // below it are left out, so the main roof's stairs run on unbroken where the two roofs meet
  // (and two dormers on opposite slopes never join up over the ridge).
  const buried = (d: number, y: number) => d < 0 && y <= h.yTop + 1 - d;
  for (let d = -dd; d <= 0; d++) {
    for (const u of [a, a + w - 1]) {
      const [x, z] = P(fr, u, d);
      // Timber corner posts at the front, wall behind.
      for (let y = yb; y < y0; y++) g.set(x, y, z, d === 0 ? g.oriented('accent', x, y, z, 'minecraft:oak_log', 'y') : g.role('wall', x, y, z, 'minecraft:oak_planks'));
    }
  }
  // Open shutters beside the window and, with room for a sill, a flower box under it.
  const trap = trapdoorFor(g.role('door', a, yb, a, 'minecraft:oak_door'));
  for (const u of [a, a + w - 1]) {
    const [x, z] = P(fr, u, 1);
    g.deco(x, y0 - 1, z, withProps(trap, { facing: f.side, half: 'bottom', open: 'true', powered: 'false', waterlogged: 'false' }));
  }
  if (wallRows === 2 && h.s.details !== 'plain') {
    for (let u = a + 1; u < a + w - 1; u++) {
      const [x, z] = P(fr, u, 1);
      g.decoGroup([
        [x, yb, z, withProps(trap, { facing: f.side, half: 'top', open: 'false', powered: 'false', waterlogged: 'false' })],
        [x, yb + 1, z, flowerAt(x, z, h.s.seed + u, POTTED)],
      ]);
    }
  }
  for (let u = a + 1; u < a + w - 1; u++) {
    const [x, z] = P(fr, u, 0);
    if (wallRows === 2) g.set(x, yb, z, g.role('wall', x, yb, z, 'minecraft:oak_planks'));
    g.deco(x, y0 - 1, z, g.role('window', x, y0 - 1, z, 'minecraft:glass_pane'));
  }
  for (let i = 0; ; i++) {
    const ua = a + i;
    const ub = a + w - 1 - i;
    if (ua > ub) break;
    const y = y0 + i;
    for (let d = -dd; d <= 1; d++) {
      if (buried(d, y)) continue;
      if (ua === ub) {
        const [x, z] = P(fr, ua, d);
        if (i > 0 && !buried(d, y - 1)) g.set(x, y - 1, z, g.role('roofBlock', x, y - 1, z, 'minecraft:spruce_planks'));
        g.set(x, y, z, withProps(g.role('roofSlab', x, y, z, 'minecraft:spruce_slab'), { type: 'bottom', waterlogged: 'false' }));
      } else {
        const [ax, az] = P(fr, ua, d);
        const [bx, bz] = P(fr, ub, d);
        g.set(ax, y, az, stairs(g, ax, y, az, tDir(fr, 1)));
        g.set(bx, y, bz, stairs(g, bx, y, bz, tDir(fr, -1)));
        // Thicken the front overhang (row 0 sits over the shutters).
        if (d === 1 && i > 0) {
          g.set(ax, y - 1, az, stairs(g, ax, y - 1, az, tDir(fr, -1), 'top'));
          g.set(bx, y - 1, bz, stairs(g, bx, y - 1, bz, tDir(fr, 1), 'top'));
        }
        // Close the front gable.
        if (d === 0) for (let u = ua + 1; u < ub; u++) {
          const [x, z] = P(fr, u, 0);
          g.set(x, y, z, g.role('wall', x, y, z, 'minecraft:oak_planks'));
        }
      }
    }
    if (ua === ub) break;
  }
  // The space inside the dormer is interior, so the main roof opens up behind the window.
  for (let u = a + 1; u < a + w - 1; u++) {
    const i = Math.min(u - a, a + w - 1 - u);
    for (let d = -dd; d <= -1; d++) {
      const [x, z] = P(fr, u, d);
      for (let y = yb; y < y0 + i; y++) if (!g.has(x, y, z)) g.inside(x, y, z);
    }
  }
  return true;
}

function leanTo(g: GenContext, h: Host, f: Feature): boolean {
  const { fr } = featureFrame(h, f);
  const w = widthOf(f);
  const dp = clamp(Math.round(f.depth), 3, 10);
  const a = startOf(fr, f.at, w);
  // Against a house the lean-to gets its own back wall just outside the house wall (the two are
  // opened up between the rooms), so its roof never cuts into the house wall. Against a round
  // tower it reaches into the tower to meet the curved wall.
  const d0 = h.kind === 'tower' ? -h.r : 1;
  const [ax, az] = P(fr, a, d0);
  const [bx, bz] = P(fr, a + w - 1, dp);
  const host = h.s;
  const hs: HouseShape = {
    id: `${host.id}-leanto`,
    kind: 'house',
    paletteId: host.paletteId,
    seed: host.seed + 101,
    baseY: h.by,
    x0: Math.min(ax, bx),
    x1: Math.max(ax, bx),
    z0: Math.min(az, bz),
    z1: Math.max(az, bz),
    floors: 1,
    floorHeight: clamp(Math.round(f.height), 3, 6),
    roof: 'shed',
    roofAxis: 'auto',
    shedSide: OPPOSITE[f.side] as Side,
    jetty: false,
    overhang: 1,
    windowSpacing: host.kind === 'house' ? host.windowSpacing : 4,
    pillars: host.kind === 'house' ? host.pillars : true,
    beams: host.kind === 'house' ? host.beams : true,
    door: f.door,
    doorSide: f.side,
    chimney: false,
    details: host.kind === 'house' ? host.details : host.details ? 'cozy' : 'plain',
    weathering: host.weathering,
    features: [],
  };
  genHouse(hs, g, { wallSpan: g.span ?? undefined, shedHighOverhang: 0 });
  return true;
}

function turret(g: GenContext, h: HouseHost, f: Feature): boolean {
  const { fr, L, rect } = featureFrame(h, f);
  const r = clamp(Math.round(f.radius), 1, 4);
  const [cx, cz] = P(fr, clamp(Math.round(f.at), 0, fr.len - 1), 0);
  const baseY = storey(h, L).floor + 1;
  const ts: TowerShape = {
    id: `${h.s.id}-turret`,
    kind: 'tower',
    paletteId: h.s.paletteId,
    seed: h.s.seed + 211,
    baseY,
    cx,
    cz,
    radius: r,
    height: h.yTop - baseY + clamp(Math.round(f.height), 1, 16),
    roof: f.roof,
    steep: true,
    windows: true,
    door: false,
    details: h.s.details !== 'plain',
    weathering: h.s.weathering,
    features: [],
  };
  const span = g.span;
  // A turret starting on an upper floor has no stone plinth halfway up the house.
  genTower(ts, g, { hollow: true, plinth: L === 0, flag: f.flag !== false });
  // The house's floors carry on through the turret (it would otherwise be a hollow shaft with a
  // hole in every floor above its base), up to the floor of the attic at the eaves.
  const inner = new Set(ringCells(r).map(([dx, dz]) => `${dx},${dz}`));
  for (let L2 = L + 1; L2 <= storeys(h); L2++) {
    const fy = storey(h, L2).floor;
    if (fy >= baseY + ts.height - 2) break;
    for (const [dx, dz] of diskCells(r)) {
      if (inner.has(`${dx},${dz}`)) continue;
      const x = cx + dx;
      const z = cz + dz;
      g.set(x, fy, z, g.role('floor', x, fy, z, 'minecraft:spruce_planks'));
    }
  }
  // Corbelling: an inverted cone of stairs under a turret that starts above the ground.
  if (L > 0) {
    g.span = span;
    for (let k = 0; ; k++) {
      const rad = r - k;
      const y = baseY - 2 - k;
      if (rad < 1) {
        if (!hostHas(h, cx, cz, rect)) g.set(cx, y, cz, g.role('foundation', cx, y, cz, 'minecraft:cobblestone'));
        break;
      }
      for (const [dx, dz] of ringCells(rad)) {
        const x = cx + dx;
        const z = cz + dz;
        if (!hostHas(h, x, z, rect)) g.set(x, y, z, stairs(g, x, y, z, dirFromVector(-dx, -dz), 'top'));
      }
      for (const [dx, dz] of diskCells(rad - 1)) {
        const x = cx + dx;
        const z = cz + dz;
        if (!hostHas(h, x, z, rect) && !g.has(x, y, z)) g.set(x, y, z, g.role('foundation', x, y, z, 'minecraft:cobblestone'));
      }
    }
  }
  return true;
}

function gallery(g: GenContext, h: TowerHost, f: Feature): boolean {
  const dp = clamp(Math.round(f.depth), 1, 2);
  const hy = h.by + clamp(Math.round(f.height), 2, h.h - 3);
  const { cx, cz, r } = h;
  const outer = new Set(ringCells(r + dp).map(([a, b]) => `${a},${b}`));
  for (const [dx, dz] of diskCells(r + dp)) {
    if (inDisk(dx, dz, r)) continue;
    const x = cx + dx;
    const z = cz + dz;
    g.set(x, hy, z, g.role('floor', x, hy, z, 'minecraft:spruce_planks'));
    for (let y = hy + 1; y <= hy + 3; y++) g.clear(x, y, z);
    if (outer.has(`${dx},${dz}`)) g.set(x, hy + 1, z, g.role('fence', x, hy + 1, z, 'minecraft:oak_fence'));
    if (inDisk(dx, dz, r + 1)) g.set(x, hy - 1, z, stairs(g, x, hy - 1, z, dirFromVector(-dx, -dz), 'top'));
  }
  // A door out onto the gallery on the chosen side.
  const v: Record<Side, [number, number]> = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
  const [vx, vz] = v[f.side];
  doorAt(g, cx + vx * r, hy + 1, cz + vz * r, f.side);
  // No arrow slit right above the gallery door (stopping below the roof).
  for (let y = hy + 3; y <= hy + 4 && y < h.by + h.h - 1; y++) g.set(cx + vx * r, y, cz + vz * r, g.role('wall', cx + vx * r, y, cz + vz * r, 'minecraft:stone_bricks'));
  if (h.s.details) {
    for (const [lx, lz] of [[r + dp, 0], [-(r + dp), 0], [0, r + dp], [0, -(r + dp)]]) {
      const x = cx + lx;
      const z = cz + lz;
      g.deco(x, hy + 2, z, standing(g.role('light', x, hy + 2, z, 'minecraft:lantern')));
    }
  }
  return true;
}

