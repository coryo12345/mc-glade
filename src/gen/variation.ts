// "Shuffle style": re-roll a building's look (roof, details, attached features) while keeping
// its footprint, size and palette. Each call gives a different but tasteful combination.

import { defaultFeature, featureProblem, type Feature, type FeatureKind, type Side, SIDES } from './features';
import type { HouseShape, Shape, TowerShape } from './shapes';

const pick = <T>(items: T[], rnd = Math.random): T => items[Math.floor(rnd() * items.length)];
const chance = (p: number, rnd = Math.random) => rnd() < p;

export function shuffleStyle(s: Shape, rnd: () => number = Math.random): void {
  if (s.kind === 'house') shuffleHouse(s, rnd);
  else if (s.kind === 'tower') shuffleTower(s, rnd);
  s.seed = Math.floor(rnd() * 1e6);
}

function shuffleHouse(s: HouseShape, rnd: () => number): void {
  const W = Math.abs(s.x1 - s.x0) + 1;
  const D = Math.abs(s.z1 - s.z0) + 1;
  s.roof = pick(['gable', 'gable', 'gable', 'hip', 'hip', 'shed'] as HouseShape['roof'][], rnd);
  if (s.roof === 'shed' && Math.max(W, D) > 9) s.roof = 'gable';
  s.roofAxis = pick(['auto', 'auto', 'x', 'z'] as HouseShape['roofAxis'][], rnd);
  s.shedSide = pick(SIDES, rnd);
  s.overhang = pick([0, 1, 1, 1, 2], rnd);
  s.pillars = chance(0.75, rnd);
  s.beams = chance(0.7, rnd);
  s.windowSpacing = pick([2, 3, 3, 4], rnd);
  s.details = pick(['cozy', 'cozy', 'lush'] as HouseShape['details'][], rnd);
  s.weathering = pick([0, 0, 1, 1, 2], rnd);
  s.chimney = chance(0.4, rnd);
  s.jetty = s.floors >= 2 && chance(0.45, rnd);

  const front = s.door ? (s.doorSide as Side) : pick(SIDES, rnd);
  const len = (side: Side) => (side === 'north' || side === 'south' ? W : D);
  const mid = (side: Side) => Math.floor((len(side) - 1) / 2);
  const features: Feature[] = [];
  const add = (kind: FeatureKind, over: Partial<Feature>) => {
    if (!featureProblem(s, kind)) features.push(defaultFeature(kind, over));
  };
  if (chance(0.45, rnd)) add('porch', { side: front, at: mid(front), width: Math.min(len(front) - 2, pick([3, 5, 5, 7], rnd)) });
  if (s.floors >= 2 && chance(0.35, rnd)) {
    const side = pick(SIDES.filter((x) => x !== front || !features.length), rnd);
    add('balcony', { side, at: mid(side), level: 2 + Math.floor(rnd() * (s.floors - 1)), width: pick([2, 3, 4], rnd) });
  }
  if (chance(0.35, rnd)) {
    const side = pick(s.roof === 'gable' ? (axisOf(s, W, D) === 'x' ? ['north', 'south'] : ['east', 'west']) : SIDES, rnd) as Side;
    const n = len(side) >= 11 ? 2 : 1;
    for (let i = 0; i < n; i++) add('dormer', { side, at: Math.round(((i + 1) * len(side)) / (n + 1)) - 1 });
  }
  if (chance(0.25, rnd)) {
    const side = pick(SIDES, rnd);
    add('bay', { side, at: mid(side), level: 1 + Math.floor(rnd() * s.floors), width: pick([3, 3, 5], rnd) });
  }
  if (chance(0.2, rnd)) {
    const side = pick(SIDES, rnd);
    add('turret', { side, at: chance(0.5, rnd) ? 0 : len(side) - 1, level: s.floors >= 2 ? 2 : 1, radius: pick([1, 2, 2], rnd), height: pick([3, 4, 6], rnd) });
  }
  s.features = features;
}

function axisOf(s: HouseShape, W: number, D: number): 'x' | 'z' {
  return s.roofAxis === 'auto' ? (W >= D ? 'x' : 'z') : s.roofAxis;
}

function shuffleTower(s: TowerShape, rnd: () => number): void {
  s.roof = pick(['cone', 'cone', 'crenellated', 'flat'] as TowerShape['roof'][], rnd);
  s.steep = chance(0.7, rnd);
  s.weathering = pick([0, 1, 1, 2], rnd);
  s.features = [];
  if (s.height >= 10 && chance(0.5, rnd)) s.features.push(defaultFeature('gallery', { side: pick(SIDES, rnd), height: Math.max(4, s.height - pick([3, 4, 6], rnd)) }));
  if (chance(0.25, rnd)) s.features.push(defaultFeature('leanTo', { side: pick(SIDES, rnd), at: s.radius, width: 5, depth: 4 }));
}
