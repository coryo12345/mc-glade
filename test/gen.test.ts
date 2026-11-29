import { describe, expect, it } from 'vitest';
import { blockName, isDoor, isStairs, parseState } from '../src/core/blockstate';
import { PRESET_PALETTES } from '../src/core/palette';
import { windowPositions } from '../src/gen/house';
import { polylineCells } from '../src/gen/lines';
import { SceneBuilder, emptyScene, type SceneData } from '../src/gen/scene';
import { defaultsFor, getHandles, moveHandle, type HouseShape, type Shape } from '../src/gen/shapes';
import { ringCells } from '../src/gen/tower';
import { packKey } from '../src/core/voxels';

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
