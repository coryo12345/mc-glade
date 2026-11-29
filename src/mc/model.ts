// Minecraft block model baking: blockstate → applied models → elements → quads.
// Pure logic (no DOM) so it can be unit tested.

import { blockName, type Dir, DIR_VEC, parseState } from '../core/blockstate';

export interface ModelFace {
  uv?: [number, number, number, number];
  texture: string;
  cullface?: Dir | 'bottom';
  rotation?: number;
  tintindex?: number;
}

export interface ModelElement {
  from: [number, number, number];
  to: [number, number, number];
  rotation?: { origin: [number, number, number]; axis: 'x' | 'y' | 'z'; angle: number; rescale?: boolean };
  faces: Partial<Record<Dir, ModelFace>>;
  shade?: boolean;
}

export interface ModelJson {
  parent?: string;
  /** Values are "#var", "ns:path", or (26.x+) { sprite, force_translucent }. */
  textures?: Record<string, string | { sprite: string; force_translucent?: boolean }>;
  elements?: ModelElement[];
  ambientocclusion?: boolean;
}

export interface AppliedModel {
  model: string;
  x?: number;
  y?: number;
  uvlock?: boolean;
  weight?: number;
}

type Variant = AppliedModel | AppliedModel[];
type Condition = Record<string, string | boolean | number> | { OR: Condition[] } | { AND: Condition[] };

export interface BlockstateJson {
  variants?: Record<string, Variant>;
  multipart?: { when?: Condition; apply: Variant }[];
}

export interface TextureInfo {
  /** Atlas rect in normalized coordinates for the 16×16 texture space. */
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  layer: 'opaque' | 'cutout' | 'translucent';
}

export type Layer = 'solid' | 'translucent';

export interface Quad {
  /** 4 corners in block-local coordinates (0..1), order TL, TR, BR, BL as seen from outside. */
  pos: number[];
  /** 4 atlas uv pairs. */
  uv: number[];
  normal: [number, number, number];
  cullface: Dir | null;
  tint: number;
  layer: Layer;
}

export interface BakedBlock {
  quads: Quad[];
  /** Full opaque cube: hides neighbour faces. */
  occludes: boolean;
  /** Full cube shape with see-through texture (glass); culls faces against the same block. */
  fullCube: boolean;
  /** Tint colour for tintindex faces (0xRRGGBB), or -1 for none. */
  tintColor: number;
}

export function nsName(ref: string): string {
  return ref.includes(':') ? ref : `minecraft:${ref}`;
}

// ---- Variant / multipart selection -------------------------------------------------------

const PREFERRED_DEFAULTS: Record<string, string[]> = {
  axis: ['y'],
  facing: ['north', 'down'],
  half: ['bottom', 'lower'],
  type: ['bottom', 'single'],
  shape: ['straight', 'north_south'],
  waterlogged: ['false'],
  open: ['false'],
  powered: ['false'],
  lit: ['false'],
  snowy: ['false'],
  hinge: ['left'],
  attached: ['false'],
  persistent: ['true'],
  face: ['floor', 'wall'],
  up: ['true'],
  north: ['false', 'none'],
  south: ['false', 'none'],
  east: ['false', 'none'],
  west: ['false', 'none'],
  hanging: ['false'],
  age: ['0'],
  rotation: ['0'],
};

function parseVariantKey(key: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!key) return out;
  for (const part of key.split(',')) {
    const [k, v] = part.split('=');
    if (k && v !== undefined) out[k.trim()] = v.trim();
  }
  return out;
}

/** All property names and values a blockstate file mentions. */
export function blockProperties(bs: BlockstateJson): Record<string, string[]> {
  const props: Record<string, string[]> = {};
  const add = (k: string, v: string) => {
    for (const vv of v.split('|')) {
      props[k] ??= [];
      if (!props[k].includes(vv)) props[k].push(vv);
    }
  };
  if (bs.variants) for (const key of Object.keys(bs.variants)) for (const [k, v] of Object.entries(parseVariantKey(key))) add(k, v);
  const walk = (c: Condition | undefined) => {
    if (!c) return;
    if ('OR' in c && Array.isArray(c.OR)) return c.OR.forEach(walk);
    if ('AND' in c && Array.isArray(c.AND)) return c.AND.forEach(walk);
    for (const [k, v] of Object.entries(c)) add(k, String(v));
  };
  bs.multipart?.forEach((p) => walk(p.when));
  return props;
}

export function defaultProps(bs: BlockstateJson): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, values] of Object.entries(blockProperties(bs))) {
    const pref = PREFERRED_DEFAULTS[k]?.find((v) => values.includes(v));
    // Multipart files only mention the "on" values (e.g. fence north=true): default to off.
    const off = bs.multipart && values.every((v) => v === 'true') ? 'false' : undefined;
    out[k] = pref ?? off ?? values[0];
  }
  return out;
}

function first(v: Variant): AppliedModel {
  return Array.isArray(v) ? v[0] : v;
}

function conditionMatches(c: Condition, props: Record<string, string>): boolean {
  if ('OR' in c && Array.isArray(c.OR)) return c.OR.some((cc) => conditionMatches(cc, props));
  if ('AND' in c && Array.isArray(c.AND)) return c.AND.every((cc) => conditionMatches(cc, props));
  return Object.entries(c).every(([k, v]) => String(v).split('|').includes(props[k] ?? ''));
}

/** Models to render for a block state. */
export function selectModels(bs: BlockstateJson, state: string): AppliedModel[] {
  const props = { ...defaultProps(bs), ...parseState(state).props };
  if (bs.variants) {
    for (const [key, v] of Object.entries(bs.variants)) {
      const kv = parseVariantKey(key);
      if (Object.entries(kv).every(([k, val]) => props[k] === val)) return [first(v)];
    }
    const any = Object.values(bs.variants)[0];
    return any ? [first(any)] : [];
  }
  if (bs.multipart) {
    return bs.multipart.filter((p) => !p.when || conditionMatches(p.when, props)).map((p) => first(p.apply));
  }
  return [];
}

// ---- Model resolution --------------------------------------------------------------------

export interface ResolvedModel {
  textures: Record<string, string>;
  elements: ModelElement[] | null;
}

export function resolveModel(name: string, models: Map<string, ModelJson>): ResolvedModel | null {
  const textures: Record<string, string> = {};
  let elements: ModelElement[] | null = null;
  let cur: string | undefined = nsName(name);
  let found = false;
  for (let depth = 0; cur && depth < 32; depth++) {
    const m = models.get(cur);
    if (!m) break;
    found = true;
    for (const [k, v] of Object.entries(m.textures ?? {})) {
      if (k in textures) continue;
      const ref = typeof v === 'string' ? v : v?.sprite;
      if (typeof ref === 'string') textures[k] = ref;
    }
    if (!elements && m.elements) elements = m.elements;
    cur = m.parent ? nsName(m.parent) : undefined;
  }
  return found ? { textures, elements } : null;
}

export function resolveTexture(ref: string | undefined, textures: Record<string, string>): string | null {
  let r = ref;
  for (let i = 0; r && r.startsWith('#') && i < 16; i++) r = textures[r.slice(1)];
  if (!r || r.startsWith('#')) return null;
  return nsName(r);
}

// ---- Geometry ----------------------------------------------------------------------------

type V3 = [number, number, number];

/** Face corners TL, TR, BR, BL (as seen from outside, texture-up = +y or north for up/down). */
export function faceCorners(dir: Dir, f: V3, t: V3): V3[] {
  switch (dir) {
    case 'north':
      return [[t[0], t[1], f[2]], [f[0], t[1], f[2]], [f[0], f[1], f[2]], [t[0], f[1], f[2]]];
    case 'south':
      return [[f[0], t[1], t[2]], [t[0], t[1], t[2]], [t[0], f[1], t[2]], [f[0], f[1], t[2]]];
    case 'west':
      return [[f[0], t[1], f[2]], [f[0], t[1], t[2]], [f[0], f[1], t[2]], [f[0], f[1], f[2]]];
    case 'east':
      return [[t[0], t[1], t[2]], [t[0], t[1], f[2]], [t[0], f[1], f[2]], [t[0], f[1], t[2]]];
    case 'up':
      return [[f[0], t[1], f[2]], [t[0], t[1], f[2]], [t[0], t[1], t[2]], [f[0], t[1], t[2]]];
    case 'down':
      return [[f[0], f[1], t[2]], [t[0], f[1], t[2]], [t[0], f[1], f[2]], [f[0], f[1], f[2]]];
  }
}

/** Texture coordinate (0..16) of a point on a face of direction `dir` (world-locked mapping). */
export function lockedUV(dir: Dir, p: V3): [number, number] {
  switch (dir) {
    case 'north':
      return [16 - p[0], 16 - p[1]];
    case 'south':
      return [p[0], 16 - p[1]];
    case 'west':
      return [p[2], 16 - p[1]];
    case 'east':
      return [16 - p[2], 16 - p[1]];
    case 'up':
      return [p[0], p[2]];
    case 'down':
      return [p[0], 16 - p[2]];
  }
}

export function defaultUV(dir: Dir, f: V3, t: V3): [number, number, number, number] {
  const c = faceCorners(dir, f, t);
  const a = lockedUV(dir, c[0]);
  const b = lockedUV(dir, c[2]);
  return [a[0], a[1], b[0], b[1]];
}

function rotateAround(p: V3, axis: 'x' | 'y' | 'z', deg: number, origin: V3, rescale: boolean): V3 {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const x = p[0] - origin[0];
  const y = p[1] - origin[1];
  const z = p[2] - origin[2];
  let r: V3;
  if (axis === 'x') r = [x, y * c - z * s, y * s + z * c];
  else if (axis === 'y') r = [x * c + z * s, y, -x * s + z * c];
  else r = [x * c - y * s, x * s + y * c, z];
  if (rescale && deg % 90 !== 0) {
    const k = 1 / Math.cos(Math.abs(rad));
    if (axis !== 'x') r[0] *= k;
    if (axis !== 'y') r[1] *= k;
    if (axis !== 'z') r[2] *= k;
  }
  return [r[0] + origin[0], r[1] + origin[1], r[2] + origin[2]];
}

/** Blockstate model rotation: x first (up → north for 90), then y (north → east for 90). */
export function rotateModel(p: V3, rx: number, ry: number): V3 {
  let [x, y, z] = [p[0] - 8, p[1] - 8, p[2] - 8];
  for (let i = 0; i < (((rx / 90) % 4) + 4) % 4; i++) [y, z] = [z, -y];
  for (let i = 0; i < (((ry / 90) % 4) + 4) % 4; i++) [x, z] = [-z, x];
  return [x + 8, y + 8, z + 8];
}

const DIRS: Dir[] = ['north', 'south', 'east', 'west', 'up', 'down'];

export function dirOfVector(v: V3): Dir {
  let best: Dir = 'up';
  let bd = -Infinity;
  for (const d of DIRS) {
    const dv = DIR_VEC[d];
    const dot = dv[0] * v[0] + dv[1] * v[1] + dv[2] * v[2];
    if (dot > bd) {
      bd = dot;
      best = d;
    }
  }
  return best;
}

function rotateDir(d: Dir, rx: number, ry: number): Dir {
  const v = DIR_VEC[d];
  const r = rotateModel([v[0] + 8, v[1] + 8, v[2] + 8], rx, ry);
  return dirOfVector([r[0] - 8, r[1] - 8, r[2] - 8]);
}

function normalOf(c: V3[]): V3 {
  const a: V3 = [c[1][0] - c[0][0], c[1][1] - c[0][1], c[1][2] - c[0][2]];
  const b: V3 = [c[3][0] - c[0][0], c[3][1] - c[0][1], c[3][2] - c[0][2]];
  // TL→TR × TL→BL points into the face for our ordering; outward normal is the reverse.
  const n: V3 = [b[1] * a[2] - b[2] * a[1], b[2] * a[0] - b[0] * a[2], b[0] * a[1] - b[1] * a[0]];
  const len = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / len, n[1] / len, n[2] / len];
}

export type TextureLookup = (name: string) => TextureInfo | undefined;

export interface BakeInput {
  elements: ModelElement[];
  textures: Record<string, string>;
  x?: number;
  y?: number;
  uvlock?: boolean;
}

export interface BakeStats {
  fullOpaqueCube: boolean;
  fullCube: boolean;
}

export function bakeElements(input: BakeInput, lookup: TextureLookup, missing: TextureInfo, out: Quad[]): BakeStats {
  const rx = input.x ?? 0;
  const ry = input.y ?? 0;
  const stats: BakeStats = { fullOpaqueCube: false, fullCube: false };
  for (const el of input.elements) {
    const f = el.from;
    const t = el.to;
    const isFull = f[0] <= 0 && f[1] <= 0 && f[2] <= 0 && t[0] >= 16 && t[1] >= 16 && t[2] >= 16 && !el.rotation?.angle;
    let allOpaque = isFull;
    let faceCount = 0;
    for (const dir of DIRS) {
      const face = el.faces?.[dir];
      if (!face) continue;
      faceCount++;
      const texName = resolveTexture(face.texture, input.textures);
      const tex = (texName && lookup(texName)) || missing;
      if (tex.layer !== 'opaque') allOpaque = false;

      let corners = faceCorners(dir, f, t);
      if (el.rotation && el.rotation.angle) {
        corners = corners.map((p) => rotateAround(p, el.rotation!.axis, el.rotation!.angle, el.rotation!.origin, !!el.rotation!.rescale));
      }
      corners = corners.map((p) => rotateModel(p, rx, ry));
      const finalDir = rotateDir(dir, rx, ry);

      let uvs: [number, number][];
      if (input.uvlock && (rx || ry)) {
        uvs = corners.map((p) => lockedUV(finalDir, p));
      } else {
        const [u1, v1, u2, v2] = face.uv ?? defaultUV(dir, f, t);
        const base: [number, number][] = [
          [u1, v1],
          [u2, v1],
          [u2, v2],
          [u1, v2],
        ];
        const r = ((((face.rotation ?? 0) / 90) % 4) + 4) % 4;
        uvs = [0, 1, 2, 3].map((i) => base[(i - r + 4) % 4]);
      }
      const uv: number[] = [];
      for (const [u, v] of uvs) {
        uv.push(tex.u0 + (u / 16) * (tex.u1 - tex.u0), tex.v0 + (v / 16) * (tex.v1 - tex.v0));
      }
      const pos: number[] = [];
      for (const p of corners) pos.push(p[0] / 16, p[1] / 16, p[2] / 16);
      const cf = face.cullface === 'bottom' ? 'down' : face.cullface;
      out.push({
        pos,
        uv,
        normal: normalOf(corners),
        cullface: cf ? rotateDir(cf, rx, ry) : null,
        tint: face.tintindex ?? -1,
        layer: tex.layer === 'translucent' ? 'translucent' : 'solid',
      });
    }
    if (isFull && faceCount === 6) {
      stats.fullCube = true;
      if (allOpaque) stats.fullOpaqueCube = true;
    }
  }
  return stats;
}

// ---- Tint colours ------------------------------------------------------------------------

export function tintFor(state: string): number {
  const n = blockName(state).replace('minecraft:', '');
  // These declare tintindex in their models but have no colour provider in game.
  if (n === 'cherry_leaves' || n === 'pale_oak_leaves') return -1;
  if (n === 'spruce_leaves') return 0x619961;
  if (n === 'birch_leaves') return 0x80a755;
  if (n.includes('water')) return 0x3f76e4;
  if (n === 'lily_pad') return 0x208030;
  if (n.endsWith('_leaves') || n === 'vine' || n.includes('vines')) return 0x77ab2f;
  if (n.includes('stem')) return 0xe0c71c;
  if (n === 'redstone_wire') return 0xc00000;
  return 0x91bd59;
}
