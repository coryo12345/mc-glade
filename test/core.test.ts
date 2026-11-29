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
