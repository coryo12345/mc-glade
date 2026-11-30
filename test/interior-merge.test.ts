// Interiors in buildings with attached features and in buildings merged together: no furniture
// in front of any door, no holes punched in outside walls, every room reachable.
import { describe, expect, it } from 'vitest';
import { PRESET_PALETTES } from '../src/core/palette';
import { packKey, unpackKey, type VoxelWorld } from '../src/core/voxels';
import { defaultFeature, type FeatureKind } from '../src/gen/features';
import { SceneBuilder } from '../src/gen/scene';
import { defaultsFor, type HouseShape, type Shape, type TowerShape } from '../src/gen/shapes';

const pal = new Map(PRESET_PALETTES.map((p) => [p.id, p]));
const P0 = PRESET_PALETTES[0].id;
const house = (id: string, over: Partial<HouseShape> = {}): HouseShape => ({ ...(defaultsFor('house', P0) as HouseShape), id, seed: 5, x0: 0, z0: 0, x1: 12, z1: 9, floors: 2, ...over });
const tower = (id: string, over: Partial<TowerShape> = {}): TowerShape => ({ ...(defaultsFor('tower', P0) as TowerShape), id, seed: 3, cx: 0, cz: 0, radius: 4, height: 14, ...over });
const off = (s: Shape): Shape => ((s.kind === 'house' || s.kind === 'tower') && s.interior ? ({ ...s, interior: { ...s.interior, enabled: false } } as Shape) : s);

const PASSABLE = /air|carpet|pressure_plate|_door\[|ladder/;

/** Doors with something the interior put right in front of (or behind) them, and holes it made in walls. */
function problems(shapes: Shape[]): { blocked: string[]; holes: string[]; world: VoxelWorld } {
  const b = new SceneBuilder();
  const on = b.build({ version: 1, name: '', shapes, edits: {} }, pal);
  const bare = new SceneBuilder().build({ version: 1, name: '', shapes: shapes.map(off), edits: {} }, pal).world;
  const w = on.world;
  const added = (x: number, y: number, z: number) => w.has(x, y, z) && !bare.has(x, y, z);
  const blocked: string[] = [];
  const v: Record<string, [number, number]> = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
  w.forEach((x, y, z, st) => {
    if (!/_door\[/.test(st) || /trapdoor/.test(st) || !st.includes('half=lower')) return;
    const f = /facing=(\w+)/.exec(st)![1];
    for (const s of [1, -1]) {
      const [dx, dz] = v[f];
      for (const dy of [0, 1]) {
        const cx = x + dx * s;
        const cz = z + dz * s;
        const n = w.get(cx, y + dy, cz) ?? 'minecraft:air';
        if (added(cx, y + dy, cz) && !PASSABLE.test(n)) blocked.push(`door ${x},${y},${z} ${f}: ${n} at ${cx},${y + dy},${cz}`);
      }
    }
  });
  // Holes: blocks of the shell gone with the interior on, where you can see outside through them.
  const stairHoles = new Set<number>();
  for (const s of shapes) for (const f of b.interiorOf(s.id)?.floors ?? []) for (const st of f.up) for (const [x, y, z] of st.holes) stairHoles.add(packKey(x, y, z));
  const holes: string[] = [];
  for (const [k] of bare.blocks) {
    if (w.blocks.has(k) || stairHoles.has(k)) continue;
    const [x, y, z] = unpackKey(k);
    // (Without an interior the shell hangs its own lamp in each storey.)
    if (/lantern/.test(bare.get(x, y, z)!)) continue;
    holes.push(`${x},${y},${z} ${bare.get(x, y, z)}`);
  }
  return { blocked, holes, world: w };
}

const FEATURES: FeatureKind[] = ['porch', 'balcony', 'bay', 'dormer', 'leanTo', 'turret'];

describe('interiors with features and merged buildings', () => {
  it('never put furniture in front of doors or make holes, with attached features', () => {
    const bad: string[] = [];
    for (const kind of FEATURES) {
      for (const side of ['north', 'south', 'east', 'west'] as const) {
        for (let seed = 1; seed <= 4; seed++) {
          const over = kind === 'balcony' || kind === 'turret' ? { level: 2 } : kind === 'bay' ? { level: seed % 2 ? 1 : 2 } : {};
          const s = house('h', { seed, features: [defaultFeature(kind, { side, at: 3, ...over })] });
          const p = problems([s]);
          for (const m of [...p.blocked, ...p.holes]) bad.push(`${kind} ${side} ${seed}: ${m}`);
        }
      }
    }
    console.log(bad.slice(0, 25).join('\n'), `\n${bad.length} problems`);
    expect(bad).toEqual([]);
  });

  it('never put furniture in front of doors or make holes, in merged buildings', () => {
    const bad: string[] = [];
    const scenes: [string, Shape[]][] = [];
    for (let seed = 1; seed <= 5; seed++) {
      scenes.push([`shared wall ${seed}`, [house('a', { seed, x1: 8 }), house('b', { seed: seed + 9, x0: 8, x1: 16, floors: 1, door: false })]]);
      scenes.push([`overlap ${seed}`, [house('a', { seed }), house('b', { seed: seed + 9, x0: 6, x1: 18, z0: 4, z1: 14, floors: 2 })]]);
      scenes.push([`L ${seed}`, [house('a', { seed, x1: 14, z1: 7 }), house('b', { seed: seed + 9, x0: 0, x1: 7, z0: 0, z1: 16, floors: 1, doorSide: 'west' })]]);
      scenes.push([`T ${seed}`, [house('a', { seed, x1: 16, z1: 7, floors: 2 }), house('b', { seed: seed + 9, x0: 5, x1: 11, z0: 4, z1: 16, floors: 2, floorHeight: 5 })]]);
      scenes.push([`tower ${seed}`, [house('a', { seed }), tower('t', { seed, cx: 12, cz: 9, radius: 4 })]]);
    }
    for (const [name, shapes] of scenes) {
      const p = problems(shapes);
      for (const m of [...p.blocked, ...p.holes]) bad.push(`${name}: ${m}`);
    }
    console.log(bad.slice(0, 25).join('\n'), `\n${bad.length} problems`);
    expect(bad).toEqual([]);
  });
});
