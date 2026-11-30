// Parametric "shapes" — the Tiny Glade-style building blocks of a scene. Each shape is pure data;
// generators turn it into voxels. Shapes stay editable after placement.

import { type Feature, featureAnchor, normalizeFeatures, slideFeature } from './features';
import { defaultInterior, type InteriorPlan, normalizeInterior } from './interior/plan';

export type ShapeKind = 'house' | 'tower' | 'wall' | 'path' | 'tree' | 'garden';
export const SHAPE_KINDS: ShapeKind[] = ['house', 'tower', 'wall', 'path', 'tree', 'garden'];
export type Pt = [number, number];

interface ShapeBase {
  id: string;
  kind: ShapeKind;
  paletteId: string;
  baseY: number;
  seed: number;
}

export interface HouseShape extends ShapeBase {
  kind: 'house';
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  floors: number;
  floorHeight: number;
  roof: 'gable' | 'hip' | 'shed' | 'flat' | 'none';
  roofAxis: 'auto' | 'x' | 'z';
  /** Shed roofs: the side the roof slopes up toward. */
  shedSide: 'north' | 'south' | 'east' | 'west';
  /** Upper floors overhang the ground floor by a block (a timber-frame jetty). */
  jetty: boolean;
  overhang: number;
  windowSpacing: number;
  pillars: boolean;
  beams: boolean;
  door: boolean;
  doorSide: 'south' | 'north' | 'east' | 'west';
  chimney: boolean;
  /** Decorations: shutters, flower boxes, lanterns, interior lights, planting. */
  details: 'plain' | 'cozy' | 'lush';
  /** 0–3: mossy/cracked blocks and hanging vines. */
  weathering: number;
  /** Porches, balconies, dormers… attached to the walls. */
  features: Feature[];
  /** Rooms, stairs and furniture inside. */
  interior?: InteriorPlan;
}

export interface TowerShape extends ShapeBase {
  kind: 'tower';
  cx: number;
  cz: number;
  radius: number;
  height: number;
  roof: 'cone' | 'crenellated' | 'flat';
  steep: boolean;
  windows: boolean;
  door: boolean;
  /** Flag on top and lanterns by the door. */
  details: boolean;
  weathering: number;
  features: Feature[];
  interior?: InteriorPlan;
}

export interface WallShape extends ShapeBase {
  kind: 'wall';
  points: Pt[];
  height: number;
  thickness: number;
  style: 'stone' | 'fence' | 'hedge';
  crenellations: boolean;
  posts: boolean;
  weathering: number;
}

export interface PathShape extends ShapeBase {
  kind: 'path';
  points: Pt[];
  width: number;
  ragged: boolean;
  /** Lamp posts every few blocks along the path. */
  lamps: boolean;
  /** Grass and flowers along the edges. */
  flowers: boolean;
}

export interface TreeShape extends ShapeBase {
  kind: 'tree';
  x: number;
  z: number;
  species: 'oak' | 'spruce' | 'birch' | 'cherry' | 'palette';
  height: number;
}

export interface GardenShape extends ShapeBase {
  kind: 'garden';
  cx: number;
  cz: number;
  radius: number;
  style: 'meadow' | 'flowers' | 'farm' | 'pond';
}

export type Shape = HouseShape | TowerShape | WallShape | PathShape | TreeShape | GardenShape;

let idCounter = 0;
export function newId(prefix = 's'): string {
  idCounter++;
  return `${prefix}${Date.now().toString(36)}${idCounter.toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
}

export function defaultsFor(kind: ShapeKind, paletteId: string): Shape {
  const base = { id: newId(), paletteId, baseY: 0, seed: Math.floor(Math.random() * 1e6) };
  switch (kind) {
    case 'house':
      return {
        ...base, kind, x0: 0, z0: 0, x1: 8, z1: 6, floors: 1, floorHeight: 4, roof: 'gable', roofAxis: 'auto', shedSide: 'north',
        jetty: false, overhang: 1, windowSpacing: 4, pillars: true, beams: true, door: true, doorSide: 'south', chimney: false,
        details: 'cozy', weathering: 0, features: [], interior: defaultInterior(),
      };
    case 'tower':
      return { ...base, kind, cx: 0, cz: 0, radius: 3, height: 12, roof: 'cone', steep: true, windows: true, door: true, details: true, weathering: 1, features: [], interior: defaultInterior() };
    case 'wall':
      return { ...base, kind, points: [], height: 4, thickness: 1, style: 'stone', crenellations: true, posts: true, weathering: 1 };
    case 'path':
      return { ...base, kind, points: [], width: 3, ragged: true, lamps: false, flowers: true };
    case 'tree':
      return { ...base, kind, x: 0, z: 0, species: 'oak', height: 6 };
    case 'garden':
      return { ...base, kind, cx: 0, cz: 0, radius: 4, style: 'meadow' };
  }
}

/** Fill in parameters missing from shapes saved by older versions (or hand-edited files). */
export function withDefaults(s: Shape, fallbackPaletteId: string): Shape {
  const d = defaultsFor(s.kind, s.paletteId ?? fallbackPaletteId);
  const out = { ...d, ...s } as Shape;
  if (out.kind === 'house' || out.kind === 'tower') {
    out.features = normalizeFeatures(out.features, out.kind);
    out.interior = normalizeInterior(out.interior);
  }
  return out;
}

// ---- Parameter specs drive the generic property editor -------------------------------------

/** `show`: only offer the parameter when it applies (e.g. ridge direction for gable roofs). */
export type ParamSpec = (
  | { key: string; label: string; type: 'int'; min: number; max: number }
  | { key: string; label: string; type: 'bool' }
  | { key: string; label: string; type: 'select'; options: string[] }
) & { show?: (target: Record<string, unknown>) => boolean };

export const PARAMS: Record<ShapeKind, ParamSpec[]> = {
  house: [
    { key: 'floors', label: 'Floors', type: 'int', min: 1, max: 6 },
    { key: 'floorHeight', label: 'Floor height', type: 'int', min: 3, max: 8 },
    { key: 'roof', label: 'Roof', type: 'select', options: ['gable', 'hip', 'shed', 'flat', 'none'] },
    { key: 'roofAxis', label: 'Ridge direction', type: 'select', options: ['auto', 'x', 'z'], show: (t) => t.roof === 'gable' },
    { key: 'shedSide', label: 'Slopes up to', type: 'select', options: ['north', 'south', 'east', 'west'], show: (t) => t.roof === 'shed' },
    { key: 'overhang', label: 'Roof overhang', type: 'int', min: 0, max: 3, show: (t) => t.roof !== 'flat' && t.roof !== 'none' },
    { key: 'jetty', label: 'Jettied upper floors', type: 'bool', show: (t) => Number(t.floors) >= 2 },
    { key: 'windowSpacing', label: 'Window spacing', type: 'int', min: 2, max: 8 },
    { key: 'pillars', label: 'Corner pillars', type: 'bool' },
    { key: 'beams', label: 'Timber beams', type: 'bool' },
    { key: 'door', label: 'Door', type: 'bool' },
    { key: 'doorSide', label: 'Door side', type: 'select', options: ['south', 'north', 'east', 'west'], show: (t) => !!t.door },
    { key: 'chimney', label: 'Chimney', type: 'bool' },
    { key: 'details', label: 'Details', type: 'select', options: ['plain', 'cozy', 'lush'] },
    { key: 'weathering', label: 'Weathering', type: 'int', min: 0, max: 3 },
    { key: 'baseY', label: 'Elevation', type: 'int', min: -16, max: 64 },
  ],
  tower: [
    { key: 'radius', label: 'Radius', type: 'int', min: 2, max: 12 },
    { key: 'height', label: 'Height', type: 'int', min: 4, max: 48 },
    { key: 'roof', label: 'Roof', type: 'select', options: ['cone', 'crenellated', 'flat'] },
    { key: 'steep', label: 'Steep roof', type: 'bool', show: (t) => t.roof === 'cone' },
    { key: 'windows', label: 'Windows', type: 'bool' },
    { key: 'door', label: 'Door', type: 'bool' },
    { key: 'details', label: 'Flag & lanterns', type: 'bool' },
    { key: 'weathering', label: 'Weathering', type: 'int', min: 0, max: 3 },
    { key: 'baseY', label: 'Elevation', type: 'int', min: -16, max: 64 },
  ],
  wall: [
    { key: 'style', label: 'Style', type: 'select', options: ['stone', 'fence', 'hedge'] },
    { key: 'height', label: 'Height', type: 'int', min: 1, max: 24 },
    { key: 'thickness', label: 'Thickness', type: 'int', min: 1, max: 4 },
    { key: 'crenellations', label: 'Crenellations', type: 'bool' },
    { key: 'posts', label: 'Corner posts', type: 'bool' },
    { key: 'weathering', label: 'Weathering', type: 'int', min: 0, max: 3 },
    { key: 'baseY', label: 'Elevation', type: 'int', min: -16, max: 64 },
  ],
  path: [
    { key: 'width', label: 'Width', type: 'int', min: 1, max: 9 },
    { key: 'ragged', label: 'Natural edges', type: 'bool' },
    { key: 'lamps', label: 'Lamp posts', type: 'bool' },
    { key: 'flowers', label: 'Flowery edges', type: 'bool' },
    { key: 'baseY', label: 'Elevation', type: 'int', min: -16, max: 64 },
  ],
  tree: [
    { key: 'species', label: 'Species', type: 'select', options: ['oak', 'spruce', 'birch', 'cherry', 'palette'] },
    { key: 'height', label: 'Height', type: 'int', min: 3, max: 20 },
    { key: 'baseY', label: 'Elevation', type: 'int', min: -16, max: 64 },
  ],
  garden: [
    { key: 'style', label: 'Style', type: 'select', options: ['meadow', 'flowers', 'farm', 'pond'] },
    { key: 'radius', label: 'Size', type: 'int', min: 1, max: 16 },
    { key: 'baseY', label: 'Elevation', type: 'int', min: -16, max: 64 },
  ],
};

export const KIND_LABEL: Record<ShapeKind, string> = {
  house: 'House',
  tower: 'Tower',
  wall: 'Wall',
  path: 'Path',
  tree: 'Tree',
  garden: 'Garden',
};

// ---- Handles: draggable control points shown when a shape is selected -------------------------

export interface Handle {
  id: string;
  x: number;
  z: number;
  kind: 'corner' | 'move' | 'radius' | 'point' | 'feature';
}

export function getHandles(s: Shape): Handle[] {
  const hs = baseHandles(s);
  // Attached features get a handle on the ground in front of them: drag it along (or around) the walls.
  if (s.kind === 'house' || s.kind === 'tower') {
    for (const f of s.features) {
      const p = featureAnchor(s, f);
      if (p) hs.push({ id: `f:${f.id}`, x: p[0], z: p[1], kind: 'feature' });
    }
  }
  return hs;
}

function baseHandles(s: Shape): Handle[] {
  switch (s.kind) {
    case 'house': {
      const hs: Handle[] = [
        { id: 'c00', x: s.x0, z: s.z0, kind: 'corner' },
        { id: 'c10', x: s.x1, z: s.z0, kind: 'corner' },
        { id: 'c11', x: s.x1, z: s.z1, kind: 'corner' },
        { id: 'c01', x: s.x0, z: s.z1, kind: 'corner' },
      ];
      hs.push({ id: 'move', x: Math.round((s.x0 + s.x1) / 2), z: Math.round((s.z0 + s.z1) / 2), kind: 'move' });
      return hs;
    }
    case 'tower':
    case 'garden':
      return [
        { id: 'move', x: s.cx, z: s.cz, kind: 'move' },
        { id: 'radius', x: s.cx + s.radius, z: s.cz, kind: 'radius' },
      ];
    case 'wall':
    case 'path': {
      const hs: Handle[] = s.points.map((p, i) => ({ id: `p${i}`, x: p[0], z: p[1], kind: 'point' as const }));
      if (s.points.length > 1) {
        const c = centroid(s.points);
        hs.push({ id: 'move', x: c[0], z: c[1], kind: 'move' });
      }
      return hs;
    }
    case 'tree':
      return [{ id: 'move', x: s.x, z: s.z, kind: 'move' }];
  }
}

function centroid(pts: Pt[]): Pt {
  let x = 0;
  let z = 0;
  for (const p of pts) {
    x += p[0];
    z += p[1];
  }
  return [Math.round(x / pts.length), Math.round(z / pts.length)];
}

/** Apply a handle drag. `x,z` is the new block position of the handle. */
export function moveHandle(s: Shape, handleId: string, x: number, z: number): void {
  if (handleId.startsWith('f:') && (s.kind === 'house' || s.kind === 'tower')) {
    const f = s.features.find((ff) => `f:${ff.id}` === handleId);
    if (f) slideFeature(s, f, x, z);
    return;
  }
  const h = getHandles(s).find((hh) => hh.id === handleId);
  if (!h) return;
  if (handleId === 'move') {
    translateShape(s, x - h.x, z - h.z);
    return;
  }
  switch (s.kind) {
    case 'house':
      if (handleId[1] === '0') s.x0 = x;
      else s.x1 = x;
      if (handleId[2] === '0') s.z0 = z;
      else s.z1 = z;
      break;
    case 'tower':
    case 'garden':
      if (handleId === 'radius') s.radius = radiusFor(s.kind, Math.hypot(x - s.cx, z - s.cz));
      break;
    case 'wall':
    case 'path': {
      const i = Number(handleId.slice(1));
      if (s.points[i]) s.points[i] = [x, z];
      break;
    }
    default:
      break;
  }
}

export function translateShape(s: Shape, dx: number, dz: number): void {
  switch (s.kind) {
    case 'house':
      s.x0 += dx;
      s.x1 += dx;
      s.z0 += dz;
      s.z1 += dz;
      break;
    case 'tower':
    case 'garden':
      s.cx += dx;
      s.cz += dz;
      break;
    case 'wall':
    case 'path':
      s.points = s.points.map(([x, z]) => [x + dx, z + dz] as Pt);
      break;
    case 'tree':
      s.x += dx;
      s.z += dz;
      break;
  }
}

/** Radius from a drag distance, clamped to the shape's slider range. */
export function radiusFor(kind: 'tower' | 'garden', dist: number): number {
  return kind === 'tower' ? clamp(Math.round(dist), 2, 12) : clamp(Math.round(dist), 1, 16);
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
