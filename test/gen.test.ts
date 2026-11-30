import { describe, expect, it } from 'vitest';
import { blockName, isDoor, isStairs, parseState } from '../src/core/blockstate';
import { PRESET_PALETTES } from '../src/core/palette';
import { windowPositions } from '../src/gen/house';
import { polylineCells } from '../src/gen/lines';
import { SceneBuilder, emptyScene, type SceneData } from '../src/gen/scene';
import { defaultsFor as shapeDefaults, getHandles, moveHandle, type HouseShape, type Shape, withDefaults } from '../src/gen/shapes';

// These tests are about the buildings' shells: no furniture inside (interiors have their own tests).
const defaultsFor = (...a: Parameters<typeof shapeDefaults>): Shape => {
  const s = shapeDefaults(...a);
  if ((s.kind === 'house' || s.kind === 'tower') && s.interior) s.interior = { ...s.interior, enabled: false };
  return s;
};
import { shuffleStyle } from '../src/gen/variation';
import { defaultFeature, type Feature, FEATURE_KINDS, type FeatureKind, featureProblem, normalizeFeatures, placementAt } from '../src/gen/features';
import { ringCells } from '../src/gen/tower';
import { packKey, registry, unpackKey } from '../src/core/voxels';

const palettes = new Map(PRESET_PALETTES.map((p) => [p.id, p]));
const pid = PRESET_PALETTES[0].id;

function build(...shapes: Shape[]) {
  const scene: SceneData = { ...emptyScene(), shapes };
  return new SceneBuilder().build(scene, palettes);
}

describe('windowPositions', () => {
  it('centres windows and avoids corners', () => {
    expect(windowPositions(7, 3)).toEqual([0 + 1, 4].map((v) => v)); // usable 1..5 → 1,4? centred
    expect(windowPositions(1, 3)).toEqual([0]);
    expect(windowPositions(5, 2)).toEqual([1, 3]);
    for (const L of [3, 4, 6, 9, 12]) {
      for (const i of windowPositions(L, 3)) {
        expect(i).toBeGreaterThanOrEqual(0);
        expect(i).toBeLessThan(L);
      }
    }
  });
});

describe('house', () => {
  const house = (over: Partial<HouseShape> = {}): HouseShape => ({ ...(defaultsFor('house', pid) as HouseShape), x0: 0, z0: 0, x1: 8, z1: 6, seed: 1, details: 'plain', ...over });

  it('generates walls, a door and a roof within the expected bounds', () => {
    const { world } = build(house());
    const b = world.bounds()!;
    expect(b.min).toEqual([-1, -1, -1]); // overhang 1
    expect(b.max[0]).toBe(9);
    expect(b.max[2]).toBe(7);
    // door on the south wall, centred
    const lower = world.get(4, 0, 6)!;
    expect(isDoor(lower)).toBe(true);
    expect(parseState(lower).props).toMatchObject({ half: 'lower', facing: 'north' });
    expect(parseState(world.get(4, 1, 6)!).props.half).toBe('upper');
    // interior is hollow
    expect(world.get(4, 1, 3)).toBeUndefined();
    // roof stairs exist and get straight shapes on the gable roof
    let stairs = 0;
    world.forEach((_x, _y, _z, s) => {
      if (isStairs(s)) {
        stairs++;
        expect(parseState(s).props.shape).toBe('straight');
      }
    });
    expect(stairs).toBeGreaterThan(20);
  });

  it('hip roof produces outer corners', () => {
    const { world } = build(house({ roof: 'hip' }));
    const shapes = new Set<string>();
    world.forEach((_x, _y, _z, s) => {
      if (isStairs(s)) shapes.add(parseState(s).props.shape);
    });
    expect(shapes.has('straight')).toBe(true);
    expect([...shapes].some((s) => s.startsWith('outer'))).toBe(true);
  });

  it('is deterministic', () => {
    const a = build(house()).world;
    const b = build(house()).world;
    expect(a.diffChunks(b).size).toBe(0);
  });

  it('logs in beams are oriented along the wall', () => {
    const { world } = build(house({ floors: 2 }));
    const beam = world.get(3, 4, 0)!; // north wall beam row at y = floorHeight
    expect(blockName(beam)).toMatch(/log|wood/);
    expect(parseState(beam).props.axis).toBe('x');
  });

  it('handles move corners and translate', () => {
    const h = house();
    moveHandle(h, 'c11', 12, 10);
    expect([h.x1, h.z1]).toEqual([12, 10]);
    moveHandle(h, 'move', 0, 0);
    const m = getHandles(h).find((x) => x.id === 'move')!;
    expect([m.x, m.z]).toEqual([0, 0]);
  });
});

describe('other shapes', () => {
  it('tower ring is closed', () => {
    for (const r of [2, 3, 5, 8]) {
      const ring = new Set(ringCells(r).map(([a, b]) => `${a},${b}`));
      // every ring cell has at least two 8-neighbours in the ring (closed loop)
      for (const key of ring) {
        const [a, b] = key.split(',').map(Number);
        let n = 0;
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if ((dx || dz) && ring.has(`${a + dx},${b + dz}`)) n++;
        expect(n).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('tower generates a cone roof', () => {
    const t = { ...defaultsFor('tower', pid), seed: 3 } as Shape;
    const { world } = build(t);
    expect(world.size).toBeGreaterThan(100);
    expect(world.bounds()!.max[1]).toBeGreaterThan(12);
  });

  it('thick lines have exact width', () => {
    expect(polylineCells([[0, 0], [10, 0]], 1).size).toBe(11);
    const w3 = [...polylineCells([[0, 0], [10, 0]], 3).values()].filter((c) => c.x === 5).map((c) => c.z).sort();
    expect(w3).toEqual([-1, 0, 1]);
  });

  it('diagonal 1-wide lines are 4-connected', () => {
    const cells = polylineCells([[0, 0], [8, 8]], 1);
    for (const { x, z } of cells.values()) {
      if (x === 8 && z === 8) continue;
      expect(cells.has(`${x + 1},${z}`) || cells.has(`${x},${z + 1}`)).toBe(true);
    }
  });

  it('paths do not overwrite earlier shapes, walls and trees generate', () => {
    const house = { ...(defaultsFor('house', pid) as HouseShape), x0: 0, z0: 0, x1: 6, z1: 6 };
    const path = { ...defaultsFor('path', pid), points: [[-5, 3], [12, 3]] } as Shape;
    const { world, owner } = build(house, path);
    expect(owner.get([...world.blocks.keys()][0])).toBeDefined();
    // foundation of the house at y=-1 survives under the path
    expect(blockName(world.get(0, -1, 3)!)).not.toMatch(/path|gravel|dirt/);
    expect(world.get(-4, -1, 3)).toBeDefined();
    const wall = { ...defaultsFor('wall', pid), points: [[0, 20], [10, 20], [10, 30]] } as Shape;
    expect(build(wall).world.size).toBeGreaterThan(50);
    for (const species of ['oak', 'spruce', 'birch', 'cherry', 'palette'] as const) {
      const tree = { ...defaultsFor('tree', pid), species } as Shape;
      const w = build(tree).world;
      let leaves = 0;
      w.forEach((_x, _y, _z, s) => {
        if (s.includes('leaves')) {
          leaves++;
          expect(parseState(s).props.persistent).toBe('true');
        }
      });
      expect(leaves, species).toBeGreaterThan(10);
    }
  });

  it('manual edits override shapes', () => {
    const scene: SceneData = { ...emptyScene(), shapes: [{ ...defaultsFor('house', pid) } as Shape], edits: { '0,1,0': 'minecraft:air', '50,0,50': 'minecraft:gold_block' } };
    const { world } = new SceneBuilder().build(scene, palettes);
    expect(world.get(0, 1, 0)).toBeUndefined();
    expect(world.get(50, 0, 50)).toBe('minecraft:gold_block');
  });
});

describe('manual edits over shapes', () => {
  it('reports positions where an edit covers a shape block', () => {
    const house = { ...(defaultsFor('house', pid) as HouseShape), x0: 0, z0: 0, x1: 6, z1: 6 };
    const scene: SceneData = { ...emptyScene(), shapes: [house], edits: { '0,1,0': 'minecraft:gold_block', '20,0,20': 'minecraft:stone' } };
    const res = new SceneBuilder().build(scene, palettes);
    expect(res.world.get(0, 1, 0)).toBe('minecraft:gold_block');
    expect(res.shadowed.has(packKey(0, 1, 0))).toBe(true);
    expect(res.shadowed.has(packKey(20, 0, 20))).toBe(false);
    expect(res.owner.has(packKey(0, 1, 0))).toBe(false);
  });
});

describe('decorations and gardens', () => {
  const all = (kind: Shape['kind'], over: Record<string, unknown>) => ({ ...defaultsFor(kind, pid), seed: 3, ...over }) as Shape;

  it('lush houses get lights, shutters, flower pots and planting; plain ones do not', () => {
    const base = { x0: 0, z0: 0, x1: 10, z1: 8, floors: 2 };
    const names = (s: Shape) => new Set([...build(s).world.counts().keys()].map(blockName));
    const lush = names(all('house', { ...base, details: 'lush' }));
    const plain = names(all('house', { ...base, details: 'plain' }));
    expect(lush.has('minecraft:lantern')).toBe(true);
    expect([...lush].some((n) => n.endsWith('_trapdoor'))).toBe(true);
    expect([...lush].some((n) => n.startsWith('minecraft:potted_'))).toBe(true);
    expect([...plain].some((n) => n.endsWith('_trapdoor') || n.startsWith('minecraft:potted_') || n === 'minecraft:lantern')).toBe(false);
  });

  it('weathering swaps in mossy blocks and hangs attached vines', () => {
    const { world } = build(all('wall', { points: [[0, 0], [20, 0]], height: 6, weathering: 3 }));
    const counts = world.counts();
    const names = [...counts.keys()].map(blockName);
    expect(names.some((n) => n.startsWith('minecraft:mossy_') || n.startsWith('minecraft:cracked_'))).toBe(true);
    let vines = 0;
    world.forEach((x, y, z, st) => {
      if (blockName(st) !== 'minecraft:vine') return;
      vines++;
      const p = parseState(st).props;
      const attached = (['north', 'south', 'east', 'west'] as const).filter((d) => p[d] === 'true');
      expect(attached.length).toBeGreaterThan(0);
      const v = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] }[attached[0]];
      expect(world.get(x + v[0], y, z + v[1])).toBeTruthy();
    });
    expect(vines).toBeGreaterThan(0);
  });

  it('generates every garden style with fireflies or water', () => {
    for (const style of ['meadow', 'flowers', 'farm', 'pond']) {
      const res = build(all('garden', { cx: 0, cz: 0, radius: 5, style }));
      expect(res.world.size).toBeGreaterThan(10);
      if (style === 'pond') expect(res.world.get(0, -1, 0)).toBe('minecraft:water[level=0]');
      if (style === 'farm') expect([...res.world.counts().keys()].some((s) => s.startsWith('minecraft:farmland'))).toBe(true);
    }
    expect(build(all('garden', { style: 'meadow' })).fx[0].kind).toBe('fireflies');
  });

  it('chimneys emit smoke and paths get lamp posts', () => {
    expect(build(all('house', { x0: 0, z0: 0, x1: 8, z1: 6, chimney: true })).fx.some((f) => f.kind === 'smoke')).toBe(true);
    const { world } = build(all('path', { points: [[0, 0], [30, 0]], lamps: true }));
    expect([...world.counts().keys()].some((s) => s.startsWith('minecraft:lantern'))).toBe(true);
  });
});

describe('merging buildings', () => {
  const mk = (id: string, over: Partial<HouseShape>): HouseShape => ({
    ...(defaultsFor('house', pid) as HouseShape),
    id,
    seed: 3,
    details: 'plain',
    door: false,
    chimney: false,
    weathering: 0,
    ...over,
  });

  it('opens walls and joins roofs where two houses overlap', () => {
    const a = mk('a', { x0: 0, z0: 0, x1: 8, z1: 6, roof: 'gable', roofAxis: 'x' });
    const b = mk('b', { x0: 4, z0: 2, x1: 10, z1: 14, roof: 'gable', roofAxis: 'z' });
    const { world } = build(a, b);
    // A's east wall runs through B's interior, B's north wall through A's interior: both gone.
    expect(world.get(8, 1, 4)).toBeUndefined();
    expect(world.get(6, 1, 2)).toBeUndefined();
    // Each column inside both buildings has a single roof surface, not two stacked roofs.
    for (const [x, z] of [[6, 4], [5, 3], [7, 5]]) {
      let stairs = 0;
      for (let y = 4; y < 30; y++) {
        const st = world.get(x, y, z);
        if (st && (isStairs(st) || blockName(st).endsWith('_slab'))) stairs++;
      }
      expect(stairs, `${x},${z}`).toBe(1);
    }
    // Walls outside the overlap are untouched.
    expect(world.get(0, 1, 3)).toBeTruthy();
    expect(world.get(10, 1, 12)).toBeTruthy();
  });

  it('removes a shared wall and keeps the floor under it', () => {
    const { world } = build(mk('a', { x0: 0, z0: 0, x1: 8, z1: 6 }), mk('b', { x0: 8, z0: 0, x1: 16, z1: 6 }));
    for (let y = 0; y < 3; y++) expect(world.get(8, y, 3), `y=${y}`).toBeUndefined();
    expect(world.get(8, -1, 3)).toBeTruthy();
    // Corners and the outer walls stay.
    expect(world.get(8, 1, 0)).toBeTruthy();
  });

  it('joins houses standing wall to wall, but not ones with a gap', () => {
    const touching = build(mk('a', { x0: 0, z0: 0, x1: 8, z1: 6 }), mk('b', { x0: 9, z0: 0, x1: 17, z1: 6 })).world;
    expect(touching.get(8, 1, 3)).toBeUndefined();
    expect(touching.get(9, 1, 3)).toBeUndefined();
    const apart = build(mk('a', { x0: 0, z0: 0, x1: 8, z1: 6 }), mk('b', { x0: 10, z0: 0, x1: 18, z1: 6 })).world;
    expect(apart.get(8, 1, 3)).toBeTruthy();
    expect(apart.get(10, 1, 3)).toBeTruthy();
  });

  it('a wall running into a house stops at its walls', () => {
    const wall = { ...(defaultsFor('wall', pid) as Shape), id: 'w', points: [[-6, 3], [14, 3]], weathering: 0 } as Shape;
    const { world } = build(mk('a', { x0: 0, z0: 0, x1: 8, z1: 6 }), wall);
    expect(world.get(4, 1, 3)).toBeUndefined();
    expect(world.get(-3, 1, 3)).toBeTruthy();
  });

  it('hides lit windows that were removed by a merge', () => {
    const a = mk('a', { x0: 0, z0: 0, x1: 8, z1: 6, details: 'cozy' });
    const alone = build(a).fx.filter((f) => f.kind === 'window').length;
    const merged = build(a, mk('b', { x0: 8, z0: 0, x1: 16, z1: 6 })).fx.filter((f) => f.kind === 'window').length;
    expect(merged).toBeLessThan(alone);
  });

  it('merges a tower into a house', () => {
    const tower = { ...(defaultsFor('tower', pid) as Shape), id: 't', cx: 8, cz: 3, radius: 3, weathering: 0, details: false } as Shape;
    const { world } = build(mk('a', { x0: 0, z0: 0, x1: 8, z1: 6 }), tower);
    // House wall inside the tower, and tower wall inside the house, are both opened.
    expect(world.get(8, 1, 3)).toBeUndefined();
    expect(world.get(5, 1, 3)).toBeUndefined();
  });
});

describe('attached features', () => {
  const mk = (over: Partial<HouseShape> = {}): HouseShape => ({
    ...(defaultsFor('house', pid) as HouseShape),
    id: 'h',
    seed: 5,
    x0: 0,
    z0: 0,
    x1: 10,
    z1: 6,
    details: 'plain',
    door: false,
    chimney: false,
    weathering: 0,
    roofAxis: 'x',
    ...over,
  });
  const feat = (kind: FeatureKind, over: Partial<Feature> = {}) => defaultFeature(kind, { side: 'south', at: 5, ...over });

  it('every feature kind generates on a suitable host, and its blocks select the host', () => {
    for (const k of FEATURE_KINDS) {
      const host: Shape = k.hosts.includes('house')
        ? mk({ floors: 2, features: [feat(k.id)] })
        : ({ ...(defaultsFor('tower', pid) as Shape), id: 'h', cx: 0, cz: 0, radius: 3, height: 16, features: [feat(k.id)] } as Shape);
      const plain = build({ ...host, features: [] } as Shape).world.size;
      const res = build(host);
      expect(res.world.size, k.id).not.toBe(plain);
      expect(res.feature.size, k.id).toBeGreaterThan(0);
      for (const [key] of res.feature) expect(res.owner.get(key)).toBe('h');
    }
  });

  it('a bay window opens into the room behind it', () => {
    const { world } = build(mk({ features: [feat('bay', { level: 1, width: 5 })] }));
    // The house wall behind the bay is gone; the bay's front is glazed.
    expect(world.get(5, 1, 6)).toBeUndefined();
    expect(blockName(world.get(5, 1, 8)!)).toMatch(/pane|glass/);
  });

  it('a dormer cuts through the roof slope', () => {
    const house = mk({ floors: 1, z1: 10 });
    const before = build(house).world;
    const { world } = build({ ...house, features: [feat('dormer')] });
    // Roof stairs where the dormer's room is are removed, and it has a window at the wall line.
    expect(before.get(5, 6, 9)).toBeTruthy();
    expect(world.get(5, 6, 9)).toBeUndefined();
    expect(blockName(world.get(5, 6, 10)!)).toMatch(/pane|glass/);
  });

  it('dormers are refused on flat roofs', () => {
    expect(featureProblem(mk({ roof: 'flat' }), 'dormer')).toBeTruthy();
    expect(build(mk({ roof: 'flat', features: [feat('dormer')] })).feature.size).toBe(0);
  });

  it('a balcony puts a door in the upper wall', () => {
    const { world } = build(mk({ floors: 2, features: [feat('balcony', { level: 2 })] }));
    const doors = [...world.blocks.values()].filter((id) => isDoor(registry.state(id)));
    expect(doors.length).toBe(2);
  });

  it('features follow the house when it moves', () => {
    const h = mk({ features: [feat('porch')] });
    const a = build(h).feature.size;
    const moved = JSON.parse(JSON.stringify(h)) as HouseShape;
    moved.x0 += 20;
    moved.x1 += 20;
    const res = build(moved);
    expect(res.feature.size).toBe(a);
    for (const [k] of res.feature) expect(unpackKey(k)[0]).toBeGreaterThanOrEqual(19);
  });

  it('feature handles slide along walls and jump to the nearest side', () => {
    const h = mk({ features: [feat('porch')] });
    const handle = getHandles(h).find((x) => x.kind === 'feature')!;
    expect(handle).toBeTruthy();
    moveHandle(h, handle.id, -4, 3);
    expect(h.features[0].side).toBe('west');
    expect(h.features[0].at).toBe(3);
  });

  it('places a feature on the clicked wall', () => {
    const h = mk({ floors: 2 });
    expect(placementAt(h, 'porch', { x: 4, y: 1, z: 0, normal: [0, 0, -1] })).toMatchObject({ side: 'north', at: 4 });
    expect(placementAt(h, 'balcony', { x: 10, y: 6, z: 3, normal: [1, 0, 0] })).toMatchObject({ side: 'east', at: 3, level: 2 });
  });

  it('jettied houses overhang the ground floor by a block', () => {
    const { world } = build(mk({ floors: 2, jetty: true, roof: 'flat' }));
    expect(world.get(-1, 1, 3)).toBeUndefined(); // ground floor keeps the footprint
    expect(world.get(-1, 6, 3)).toBeTruthy(); // the upper floor sticks out
    expect(world.get(0, 1, 3)).toBeTruthy();
  });

  it('shed roofs slope up toward the chosen side', () => {
    const { world } = build(mk({ roof: 'shed', shedSide: 'north', overhang: 0 }));
    const top = (z: number) => {
      for (let y = 40; y > 0; y--) if (world.get(5, y, z)) return y;
      return 0;
    };
    expect(top(0)).toBeGreaterThan(top(6));
  });

  it('old saves without features load with an empty list', () => {
    const raw = { ...mk() } as Partial<HouseShape>;
    delete raw.features;
    delete raw.jetty;
    const s = withDefaults(raw as Shape, pid) as HouseShape;
    expect(s.features).toEqual([]);
    expect(s.jetty).toBe(false);
    expect(normalizeFeatures([{ kind: 'nope' }, { kind: 'porch', side: 'up' }], 'house')).toMatchObject([{ kind: 'porch', side: 'south' }]);
  });
});

describe('shuffle style', () => {
  it('keeps the footprint and only adds features that fit', () => {
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 40; i++) {
      const h = { ...(defaultsFor('house', pid) as HouseShape), id: 'h', x0: 0, z0: 0, x1: 10, z1: 7, floors: 1 + (i % 3) };
      shuffleStyle(h, rnd);
      expect([h.x0, h.z0, h.x1, h.z1]).toEqual([0, 0, 10, 7]);
      for (const f of h.features) expect(featureProblem(h, f.kind)).toBeNull();
      expect(() => build(h)).not.toThrow();
    }
  });
});

describe('merge regressions', () => {
  const mk = (id: string, over: Partial<HouseShape>): HouseShape => ({
    ...(defaultsFor('house', pid) as HouseShape),
    id,
    seed: 3,
    details: 'plain',
    door: false,
    chimney: false,
    weathering: 0,
    ...over,
  });
  const tower = (id: string, cx: number, cz: number, radius: number, height: number) =>
    ({ ...(defaultsFor('tower', pid) as Shape), id, cx, cz, radius, height, weathering: 0, details: false, door: false, windows: false }) as Shape;

  it('keeps the eave of a lower house that touches a taller one', () => {
    // Ridges run along x, so the houses meet eave side to eave side.
    const low = mk('a', { x0: 0, z0: 0, x1: 8, z1: 6, roofAxis: 'x', floors: 1 });
    const high = mk('b', { x0: 0, z0: 7, x1: 8, z1: 13, roofAxis: 'x', floors: 3 });
    const { world } = build(low, high);
    for (let x = 1; x < 8; x++) {
      // The low roof's stair over its south wall line (z=6) at the eave height.
      expect(world.get(x, 5, 6), `x=${x}`).toBeTruthy();
    }
  });

  it('does not open the outside seam where two round towers meet', () => {
    const { world } = build(tower('t1', 34, 24, 4, 14), tower('t2', 40, 26, 3, 20));
    // (37, y, 27) is wall of both towers, next to open air at (37, y, 28).
    for (let y = 1; y < 12; y++) expect(world.get(37, y, 27), `y=${y}`).toBeTruthy();
  });

  it('never turns a wall into floor planks next to another roof', () => {
    const { world } = build(tower('t1', 34, 24, 4, 14), tower('t2', 40, 26, 3, 20));
    const floor = world.get(38, 17, 26);
    expect(world.get(37, 17, 26)).not.toBe(floor);
  });
});

describe('feature clearing', () => {
  it("a porch doesn't cut into the next building's wall", () => {
    const base = { ...(defaultsFor('house', pid) as HouseShape), seed: 3, details: 'plain' as const, door: false, chimney: false, weathering: 0 };
    const neighbour = { ...base, id: 'n', x0: 0, z0: 9, x1: 10, z1: 15 };
    const withPorch = { ...base, id: 'p', x0: 0, z0: 0, x1: 10, z1: 6, features: [defaultFeature('porch', { side: 'south', at: 5, width: 5, depth: 3 })] };
    // The porch (depth 3, z=7..9) reaches the neighbour's north wall at z=9.
    const { world } = build(neighbour, withPorch);
    for (let x = 3; x <= 7; x++) expect(world.get(x, 1, 9), `x=${x}`).toBeTruthy();
  });
});

describe('roof edges against a taller neighbour', () => {
  it("removes a lower roof's verge standing in front of the neighbour's gable", () => {
    const base = { ...(defaultsFor('house', pid) as HouseShape), seed: 3, details: 'plain' as const, door: false, chimney: false, weathering: 0, roofAxis: 'z' as const };
    const low = { ...base, id: 'a', x0: 0, z0: 0, x1: 8, z1: 8, floors: 1 };
    const high = { ...base, id: 'b', x0: 9, z0: 0, x1: 17, z1: 8, floors: 3 };
    const { world, owner } = build(low, high);
    // Low house's front verge (z = 9) over the neighbour's footprint (x = 9, 10) is gone…
    for (let y = 0; y < 20; y++) for (const x of [9, 10]) if (world.get(x, y, 9)) expect(owner.get(packKey(x, y, 9)), `${x},${y}`).toBe('b');
    // …while its own verge stays.
    let own = 0;
    for (let y = 0; y < 20; y++) if (owner.get(packKey(4, y, 9)) === 'a') own++;
    expect(own).toBeGreaterThan(0);
  });
});

describe('roofs meeting walls', () => {
  it("a neighbour's eave never replaces a jettied house's wall or corner post", () => {
    const base = { ...(defaultsFor('house', pid) as HouseShape), seed: 3, details: 'plain' as const, door: false, chimney: false, weathering: 0, roofAxis: 'z' as const };
    const jettied = { ...base, id: 'j', x0: 9, z0: 20, x1: 17, z1: 28, floors: 3, jetty: true };
    const low = { ...base, id: 'l', x0: 18, z0: 20, x1: 24, z1: 28, floors: 1 };
    const { world, owner } = build(jettied, low);
    for (let y = 4; y <= 10; y++) {
      expect(owner.get(packKey(18, y, 19)), `corner y=${y}`).toBe('j');
      expect(isStairs(world.get(17, y, 19) ?? ''), `wall y=${y}`).toBe(false);
    }
  });
});

describe('cone roofs', () => {
  it('have no holes in any layer', () => {
    for (const radius of [2, 3, 4, 5, 6, 8]) {
      for (const steep of [true, false]) {
        const t = { ...(defaultsFor('tower', pid) as Shape), id: 't', cx: 0, cz: 0, radius, height: 10, roof: 'cone', steep, details: false, weathering: 0 } as Shape;
        const { world } = build(t);
        // Every column inside the eave ring has a roof block at or above the eave layer.
        for (let x = -radius - 1; x <= radius + 1; x++) {
          for (let z = -radius - 1; z <= radius + 1; z++) {
            if (x * x + z * z >= (radius + 0.5) * (radius + 0.5)) continue;
            let covered = false;
            for (let y = 9; y < 40 && !covered; y++) covered = !!world.get(x, y, z);
            expect(covered, `r=${radius} steep=${steep} ${x},${z}`).toBe(true);
          }
        }
        // No gaps within the eave layer itself.
        const R = radius + 1;
        for (let x = -R; x <= R; x++) for (let z = -R; z <= R; z++) if (x * x + z * z < (R + 0.5) * (R + 0.5)) expect(world.get(x, 9, z), `eave r=${radius} ${x},${z}`).toBeTruthy();
      }
    }
  });
});

describe('lean-to against a house', () => {
  it('joins the rooms without cutting slabs into the house wall', () => {
    const h = {
      ...(defaultsFor('house', pid) as HouseShape),
      id: 'h', seed: 3, x0: 0, z0: 0, x1: 10, z1: 7, floors: 1, roofAxis: 'x' as const, details: 'plain' as const, door: false, chimney: false, weathering: 0,
      features: [defaultFeature('leanTo', { side: 'east', at: 3, width: 5, depth: 4, height: 3 })],
    };
    const { world } = build(h);
    // Gable end wall (x = 10) above the lean-to's ceiling: no roof slabs or stairs in it.
    for (let z = 0; z <= 7; z++) for (let y = 4; y <= 8; y++) {
      const st = world.get(10, y, z);
      if (st) expect(/_slab/.test(st), `${y},${z}`).toBe(false);
    }
    // The rooms are joined at ground level, with floor under the opening.
    expect(world.get(10, 1, 3)).toBeUndefined();
    expect(world.get(11, 1, 3)).toBeUndefined();
    expect(world.get(10, -1, 3)).toBeTruthy();
  });
});

describe('doors and dormers', () => {
  it('puts no window above a house door', () => {
    for (const floorHeight of [4, 5, 6]) {
      const h = { ...(defaultsFor('house', pid) as HouseShape), id: 'h', seed: 1, x0: 0, z0: 0, x1: 10, z1: 6, floors: 1, floorHeight, door: true, doorSide: 'south' as const };
      const { world } = build(h);
      for (let y = 2; y < floorHeight; y++) expect(/pane|glass/.test(world.get(5, y, 6) ?? ''), `fh=${floorHeight} y=${y}`).toBe(false);
    }
  });
  it('keeps dormers on hip roofs clear of the end slopes', async () => {
    const { leaks } = await import('./leak');
    for (const at of [0, 1, 5, 9]) {
      for (const width of [3, 4, 5, 7]) {
        const h = { ...(defaultsFor('house', pid) as HouseShape), id: 'h', seed: 1, x0: 0, z0: 0, x1: 10, z1: 7, roof: 'hip' as const, details: 'plain' as const, chimney: false, door: false,
          features: [defaultFeature('dormer', { side: 'north', at, width })] };
        expect(leaks([h]), `at=${at} w=${width}`).toEqual([]);
      }
    }
  });
});

describe('jettied ground floor', () => {
  it('keeps the full floor height and stays watertight', async () => {
    const { leaks } = await import('./leak');
    const base = { ...(defaultsFor('house', pid) as HouseShape), id: 'h', seed: 1, x0: 0, z0: 0, x1: 10, z1: 7, floors: 2, floorHeight: 4, details: 'plain' as const, chimney: false };
    const plain = build(base).world;
    const jettied = build({ ...base, jetty: true }).world;
    // Ground-floor wall up to the beam is as tall as without a jetty (y 0..3 at the front wall).
    for (let y = 0; y < 4; y++) expect(jettied.get(2, y, 7), `y=${y}`).toBeTruthy();
    expect(jettied.get(2, 4, 7)).toBe(plain.get(2, 4, 7));
    for (const roof of ['gable', 'hip', 'flat'] as const) expect(leaks([{ ...base, jetty: true, roof, features: [defaultFeature('balcony', { side: 'south', at: 5, level: 2 }), defaultFeature('dormer', { side: 'south', at: 5 })] }]), roof).toEqual([]);
  });
});

describe('watertight merges', () => {
  it('leaves no hole into any building where houses and towers overlap', async () => {
    const { leaks } = await import('./leak');
    const H = (id: string, o: Partial<HouseShape>) => ({ ...(defaultsFor('house', pid) as HouseShape), id, seed: 2, details: 'plain', chimney: false, door: false, ...o }) as Shape;
    const T = (id: string, cx: number, cz: number) => ({ ...(defaultsFor('tower', pid) as Shape), id, cx, cz, radius: 3, height: 12, door: false, details: false }) as Shape;
    // A sample of the cases that used to leak (lower roof against a taller wall, shed roofs).
    const cases: Shape[][] = [
      [H('a', { x0: 0, z0: 0, x1: 10, z1: 7, floors: 1, roofAxis: 'z' }), H('b', { x0: 5, z0: 3, x1: 13, z1: 9, floors: 3, roofAxis: 'x' })],
      [H('a', { x0: 0, z0: 0, x1: 10, z1: 7, floors: 1, roof: 'shed' }), H('b', { x0: 4, z0: -4, x1: 12, z1: 2, floors: 2 })],
      [H('a', { x0: 0, z0: 0, x1: 10, z1: 7, floors: 2, roof: 'hip' }), H('b', { x0: 5, z0: 3, x1: 13, z1: 9, floors: 1, roof: 'hip', roofAxis: 'z' })],
      [H('a', { x0: 0, z0: 0, x1: 10, z1: 7, floors: 1, roof: 'shed' }), T('b', 12, 3)],
      [H('a', { x0: 0, z0: 0, x1: 10, z1: 7, floors: 1, roof: 'hip', roofAxis: 'z' }), T('b', 6, -1)],
    ];
    for (const [i, c] of cases.entries()) {
      expect(leaks(c), `case ${i}`).toEqual([]);
      expect(leaks([...c].reverse()), `case ${i} reversed`).toEqual([]);
    }
  });

  it('gives every attached feature a unique id', () => {
    const f = defaultFeature('porch');
    expect(new Set(normalizeFeatures([f, { ...f }, { ...f }], 'house').map((x) => x.id)).size).toBe(3);
  });
});

describe('dormers on both slopes', () => {
  it("don't run their roofs over the main ridge", () => {
    for (const z1 of [6, 8]) {
      const h = { ...(defaultsFor('house', pid) as HouseShape), id: 'h', seed: 1, x0: 0, z0: 0, x1: 8, z1, roofAxis: 'x' as const, details: 'plain' as const, chimney: false, door: false };
      const plain = build(h).world;
      const both = build({ ...h, features: [defaultFeature('dormer', { side: 'north', at: 4 }), defaultFeature('dormer', { side: 'south', at: 4 })] }).world;
      // The whole ridge column (top two blocks over the ridge line) matches the house without dormers.
      const rz = z1 / 2;
      for (let x = 0; x <= 8; x++) for (let y = 0; y < 30; y++) if (plain.get(x, y, rz) && !plain.get(x, y + 2, rz)) expect(both.get(x, y, rz), `${x},${y}`).toBe(plain.get(x, y, rz));
    }
  });
});

describe('chimney', () => {
  it('is topped by a lit campfire boxed in by open trapdoors', () => {
    const h = { ...(defaultsFor('house', pid) as HouseShape), id: 'h', seed: 1, x0: 0, z0: 0, x1: 8, z1: 6, chimney: true, details: 'plain' as const };
    const { world } = build(h);
    let top = -1;
    for (let y = 0; y < 30; y++) if (world.get(7, y, 1)) top = y;
    const st = world.get(7, top, 1)!;
    expect(blockName(st)).toBe('minecraft:campfire');
    expect(st).toContain('lit=true');
    for (const [dx, dz, f] of [[0, -1, 'north'], [0, 1, 'south'], [1, 0, 'east'], [-1, 0, 'west']] as const) {
      const t = world.get(7 + dx, top, 1 + dz)!;
      expect(t, f).toMatch(/_trapdoor\[/);
      expect(t).toContain(`facing=${f}`);
      expect(t).toContain('open=true');
    }
  });
});

describe('thick overhangs', () => {
  it('puts an upside-down stair, facing the other way, under overhanging roof stairs except the lowest', () => {
    const h = { ...(defaultsFor('house', pid) as HouseShape), id: 'h', seed: 1, x0: 0, z0: 0, x1: 8, z1: 6, overhang: 2, roofAxis: 'x' as const, details: 'plain' as const, chimney: false };
    const { world } = build(h);
    let checked = 0;
    for (let x = -2; x <= 10; x++) for (let z = -2; z <= 8; z++) for (let y = 0; y < 20; y++) {
      if (x >= 0 && x <= 8 && z >= 0 && z <= 6) continue;
      const st = world.get(x, y, z);
      if (!st || !isStairs(st) || !st.includes('half=bottom')) continue;
      const f = /facing=(\w+)/.exec(st)![1];
      const v = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] }[f as 'north']!;
      const lowerStep = world.get(x - v[0], y - 1, z - v[1]);
      const below = world.get(x, y - 1, z);
      if (lowerStep && isStairs(lowerStep) && lowerStep.includes('half=bottom')) {
        expect(below, `${x},${y},${z}`).toBeTruthy();
        expect(below).toContain('half=top');
        checked++;
      } else expect(below?.includes('half=top') && isStairs(below), `eave ${x},${y},${z}`).toBeFalsy();
    }
    expect(checked).toBeGreaterThan(20);
  });
});

describe('decorations give way', () => {
  const H = (id: string, o: Partial<HouseShape>) => ({ ...(defaultsFor('house', pid) as HouseShape), id, seed: 3, weathering: 0, chimney: false, ...o }) as HouseShape;
  it("never replace another building's wall, whichever comes first in the scene", () => {
    // B's flat-roof parapet (x=12) stands where A's upper-floor shutters go (x = 11 + 1).
    const a = H('a', { x0: 0, z0: 0, x1: 11, z1: 8, floors: 2, details: 'lush', door: false });
    const b = H('b', { x0: 12, z0: -6, x1: 20, z1: 14, floors: 1, roof: 'flat', details: 'plain', door: false });
    const alone = build(b).world;
    let checked = 0;
    for (const order of [[a, b], [b, a]]) {
      const { world } = build(...order);
      for (let z = -6; z <= 14; z++) for (let y = 0; y < 12; y++) {
        // Wherever B has a block of its own, it is still B's block (no shutter or pot from A).
        const own = alone.get(12, y, z);
        if (!own || !world.get(12, y, z)) continue;
        checked++;
        expect(/trapdoor|pot|lantern|pane|glass/.test(world.get(12, y, z)!), `${y},${z}`).toBe(/trapdoor|pot|lantern|pane|glass/.test(own));
      }
    }
    expect(checked).toBeGreaterThan(20);
  });
  it('bay windows have a solid top', () => {
    const h = H('h', { x0: 0, z0: 0, x1: 10, z1: 6, floors: 2, details: 'plain', door: false, features: [defaultFeature('bay', { side: 'south', at: 5, level: 1, width: 5, depth: 3 })] });
    const { world } = build(h);
    const top = world.get(5, 4, 8)!;
    expect(/_slab|_stairs/.test(top), top).toBe(false);
  });
});

describe('bay windows and flower boxes', () => {
  const H = (o: Partial<HouseShape>) => ({ ...(defaultsFor('house', pid) as HouseShape), id: 'h', seed: 3, x0: 0, z0: 0, x1: 10, z1: 6, floors: 2, weathering: 0, chimney: false, door: false, ...o }) as HouseShape;
  it('corbels start one block back from the front of the bay', () => {
    const { world } = build(H({ details: 'plain', features: [defaultFeature('bay', { side: 'south', at: 5, level: 2, width: 3, depth: 2 })] }));
    // Bay floor at y=4 (first floor), front at z=8: nothing under the front row, a stair under z=7.
    expect(world.get(5, 3, 8)).toBeUndefined();
    expect(isStairs(world.get(5, 3, 7) ?? '')).toBe(true);
    expect(world.get(5, 2, 7)).toBeUndefined();
  });
  it('a flower box and its pot are removed together', () => {
    // A lush house has flower boxes under every window; a bay over one of them takes the space.
    const base = H({ details: 'lush' });
    const plain = build(base).world;
    // An upper-floor bay three deep: its corbel steps down into the ground-floor flower boxes.
    const res = build({ ...base, features: [defaultFeature('bay', { side: 'south', at: 3, level: 2, width: 3, depth: 3 })] });
    let boxes = 0;
    for (let x = -1; x <= 11; x++) for (let y = 0; y < 12; y++) for (let z = 6; z <= 9; z++) {
      const st = res.world.get(x, y, z) ?? '';
      const box = /trapdoor/.test(st) && st.includes('half=top') && st.includes('open=false');
      if (box) {
        boxes++;
        expect(/potted_|flower_pot/.test(res.world.get(x, y + 1, z) ?? ''), `box without pot ${x},${y},${z}`).toBe(true);
      }
      if (/potted_|flower_pot/.test(st)) {
        const under = res.world.get(x, y - 1, z) ?? '';
        expect(/trapdoor/.test(under), `pot without box ${x},${y},${z}`).toBe(true);
      }
    }
    // Some boxes remain away from the bay, and the bay did take the space of others.
    expect(boxes).toBeGreaterThan(0);
    const before = [...plain.blocks.values()].filter((id) => /trapdoor/.test(registry.state(id))).length;
    expect(before).toBeGreaterThan(boxes);
  });
});

describe('turret flag', () => {
  const wool = (flag: boolean) => {
    const s = { ...(defaultsFor('house', pid) as HouseShape), x0: 0, z0: 0, x1: 8, z1: 6, seed: 1, floors: 2, details: 'cozy' as const, features: [defaultFeature('turret', { id: 't', side: 'south', at: 0, flag })] };
    const { world } = build(s);
    return [...world.blocks.values()].filter((id) => /_wool$/.test(blockName(registry.state(id)))).length;
  };
  it('flies a pennant when on and none when off', () => {
    expect(wool(true)).toBe(9);
    expect(wool(false)).toBe(0);
  });
});
