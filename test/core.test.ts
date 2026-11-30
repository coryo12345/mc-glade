import { describe, expect, it } from 'vitest';
import { canonical, formatState, parseState, withProps } from '../src/core/blockstate';
import { pickBlock, PRESET_PALETTES, normalizePalette } from '../src/core/palette';
import { postProcess, stairShape } from '../src/core/postprocess';
import { packKey, unpackKey, VoxelWorld } from '../src/core/voxels';

describe('blockstate', () => {
  it('parses and formats canonically', () => {
    const s = parseState('oak_stairs[half=bottom,facing=north]');
    expect(s.name).toBe('minecraft:oak_stairs');
    expect(s.props).toEqual({ half: 'bottom', facing: 'north' });
    expect(formatState(s)).toBe('minecraft:oak_stairs[facing=north,half=bottom]');
    expect(canonical('stone')).toBe('minecraft:stone');
  });
  it('overrides props', () => {
    expect(withProps('minecraft:oak_log', { axis: 'x' })).toBe('minecraft:oak_log[axis=x]');
    expect(withProps('minecraft:oak_log[axis=x]', { axis: undefined })).toBe('minecraft:oak_log');
  });
});

describe('voxels', () => {
  it('packs keys reversibly including negatives', () => {
    for (const p of [
      [0, 0, 0],
      [-5, -1, 7],
      [4000, 300, -4000],
    ] as [number, number, number][]) {
      expect(unpackKey(packKey(...p))).toEqual(p);
    }
  });
  it('tracks bounds and diffs chunks', () => {
    const a = new VoxelWorld();
    a.set(0, 0, 0, 'stone');
    a.set(20, 5, -3, 'dirt');
    expect(a.bounds()).toEqual({ min: [0, 0, -3], max: [20, 5, 0] });
    const b = a.clone();
    b.set(20, 5, -3, 'minecraft:air');
    b.set(1, 1, 1, 'stone');
    expect([...b.diffChunks(a)].sort()).toEqual(['0,0,0', '1,0,-1']);
  });
});

describe('palette', () => {
  it('weighted pick is deterministic and respects weights', () => {
    const list = [
      { block: 'a', weight: 9 },
      { block: 'b', weight: 1 },
    ];
    expect(pickBlock(list, 1, 2, 3)).toBe(pickBlock(list, 1, 2, 3));
    let a = 0;
    for (let i = 0; i < 2000; i++) if (pickBlock(list, i, 0, 0) === 'a') a++;
    expect(a / 2000).toBeGreaterThan(0.85);
    expect(a / 2000).toBeLessThan(0.95);
  });
  it('normalizes partial palettes', () => {
    const p = normalizePalette({ id: 'x', name: 'X', roles: { wall: [{ block: 'minecraft:stone', weight: 1 }] } as never });
    expect(p.roles.wall[0].block).toBe('minecraft:stone');
    expect(p.roles.roofStairs.length).toBeGreaterThan(0);
  });
  it('gradient mode runs bottom to top', () => {
    const list = [{ block: 'a', weight: 1 }, { block: 'b', weight: 1 }];
    let lowA = 0;
    let highB = 0;
    for (let i = 0; i < 500; i++) {
      if (pickBlock(list, i, 0, i % 7, 1, 'gradient', 0.05) === 'a') lowA++;
      if (pickBlock(list, i, 20, i % 7, 1, 'gradient', 0.95) === 'b') highB++;
    }
    expect(lowA).toBe(500);
    expect(highB).toBe(500);
  });
  it('patch mode keeps proportions but clusters blocks', () => {
    const list = [{ block: 'a', weight: 1 }, { block: 'b', weight: 1 }];
    let a = 0;
    let same = 0;
    let sameRandom = 0;
    const N = 40;
    for (let x = 0; x < N; x++) {
      for (let y = 0; y < N; y++) {
        const p = pickBlock(list, x, y, 0, 5, 'patches');
        if (p === 'a') a++;
        if (p === pickBlock(list, x + 1, y, 0, 5, 'patches')) same++;
        if (pickBlock(list, x, y, 0, 5) === pickBlock(list, x + 1, y, 0, 5)) sameRandom++;
      }
    }
    expect(a / (N * N)).toBeGreaterThan(0.35);
    expect(a / (N * N)).toBeLessThan(0.65);
    expect(same).toBeGreaterThan(sameRandom * 1.3);
  });
  it('keeps valid role modes when normalizing', () => {
    const p = normalizePalette({ id: 'x', name: 'X', roles: {} as never, modes: { wall: 'gradient', roofStairs: 'bogus' as never } });
    expect(p.modes).toEqual({ wall: 'gradient' });
  });
  it('presets have unique ids', () => {
    expect(new Set(PRESET_PALETTES.map((p) => p.id)).size).toBe(PRESET_PALETTES.length);
  });
  it('presets have every role filled', () => {
    for (const p of PRESET_PALETTES) for (const [r, list] of Object.entries(p.roles)) expect(list.length, `${p.name}.${r}`).toBeGreaterThan(0);
  });
});

describe('postprocess', () => {
  it('computes outer stair corners like Minecraft', () => {
    const w = new VoxelWorld();
    // An L of stairs: a row facing south along x, and a column facing east along z meeting at (0,0,0).
    w.set(0, 0, 0, 'oak_stairs[facing=south,half=bottom]');
    w.set(1, 0, 0, 'oak_stairs[facing=south,half=bottom]');
    w.set(0, 0, 1, 'oak_stairs[facing=east,half=bottom]');
    expect(stairShape(w, 0, 0, 0, w.get(0, 0, 0)!)).toBe('outer_left');
    expect(stairShape(w, 1, 0, 0, w.get(1, 0, 0)!)).toBe('straight');
  });
  it('computes inner stair corners', () => {
    const w = new VoxelWorld();
    w.set(0, 0, 0, 'oak_stairs[facing=north,half=bottom]');
    w.set(0, 0, 1, 'oak_stairs[facing=east,half=bottom]');
    // front of (0,0,0) is south (0,0,1) which faces east = clockwise(north) → inner_right
    expect(stairShape(w, 0, 0, 0, w.get(0, 0, 0)!)).toBe('inner_right');
  });
  it('connects fences and panes', () => {
    const w = new VoxelWorld();
    w.set(0, 0, 0, 'oak_fence');
    w.set(1, 0, 0, 'oak_fence');
    w.set(0, 0, 1, 'stone');
    w.set(5, 0, 0, 'glass_pane');
    w.set(5, 0, 1, 'glass_pane');
    postProcess(w);
    expect(parseState(w.get(0, 0, 0)!).props).toMatchObject({ east: 'true', south: 'true', north: 'false', west: 'false' });
    expect(parseState(w.get(1, 0, 0)!).props).toMatchObject({ west: 'true', east: 'false' });
    expect(parseState(w.get(5, 0, 0)!).props).toMatchObject({ south: 'true', north: 'false' });
  });
  it('sets wall posts and sides', () => {
    const w = new VoxelWorld();
    w.set(0, 0, 0, 'cobblestone_wall');
    w.set(1, 0, 0, 'cobblestone_wall');
    w.set(2, 0, 0, 'cobblestone_wall');
    postProcess(w);
    expect(parseState(w.get(1, 0, 0)!).props).toMatchObject({ east: 'low', west: 'low', north: 'none', up: 'false' });
    expect(parseState(w.get(0, 0, 0)!).props).toMatchObject({ east: 'low', up: 'true' });
  });
});

describe('normalizePalette weights', () => {
  it('keeps zero weights and defaults invalid ones to 1', () => {
    const p = normalizePalette({ id: 'x', name: 'x', roles: { wall: [{ block: 'minecraft:stone', weight: 0 }, { block: 'minecraft:dirt', weight: 'abc' as unknown as number }] } as never });
    expect(p.roles.wall.map((b) => b.weight)).toEqual([0, 1]);
  });
});

describe('preset upgrades', () => {
  it('adds new presets next to their neighbours, keeps them across reloads, and respects deletions', async () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    };
    const { loadPalettes, markPresetDeleted } = await import('../src/storage');
    const ids = PRESET_PALETTES.map((p) => p.id);
    // An older save: only some presets, plus one of the user's own. The old "seen" key that hid
    // presets after the first reload is ignored.
    const old = PRESET_PALETTES.filter((p) => !p.id.match(/market|cobble-spruce|burgher|thatch|tuff|royal|timber|fieldstone|desert/));
    store.set('mcglade.palettes', JSON.stringify([...old, { ...PRESET_PALETTES[0], id: 'mine', name: 'Mine' }]));
    store.set('mcglade.presetsSeen', JSON.stringify(ids));
    markPresetDeleted('preset-desert');
    const first = loadPalettes().map((p) => p.id);
    expect(first.slice(0, 10)).toEqual(ids.slice(0, 10));
    expect(first).not.toContain('preset-desert');
    expect(first[first.length - 1]).toBe('mine');
    // Reloading keeps them (this used to lose every preset added on the previous load).
    expect(loadPalettes().map((p) => p.id)).toEqual(first);
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });
});
