// Every outside door and every stair end can be reached from every other through the building,
// walking on the blocks as built (furniture, partitions and stairs in the way).
import { describe, expect, it } from 'vitest';
import { PRESET_PALETTES } from '../src/core/palette';
import type { VoxelWorld } from '../src/core/voxels';
import { defaultFeature } from '../src/gen/features';
import type { ResolvedInterior } from '../src/gen/interior/layout';
import type { FloorPlan } from '../src/gen/interior/plan';
import { ck, unck } from '../src/gen/interior/space';
import { SceneBuilder } from '../src/gen/scene';
import { defaultsFor, type HouseShape, type Shape, type TowerShape } from '../src/gen/shapes';

const pal = new Map(PRESET_PALETTES.map((p) => [p.id, p]));
const house = (id: string, over: Partial<HouseShape> = {}): HouseShape => ({ ...(defaultsFor('house', PRESET_PALETTES[0].id) as HouseShape), id, seed: 5, x0: 0, z0: 0, x1: 12, z1: 9, floors: 2, ...over });

const SIDE: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** Can you stand in this column (nothing solid at your feet or head)? */
const open = (w: VoxelWorld, x: number, y: number, z: number) =>
  [0, 1].every((dy) => {
    const s = w.get(x, y + dy, z);
    return !s || /carpet|pressure_plate|_door\[|ladder|hanging=true/.test(s);
  });

/** Places on each floor that must all join up: insides of outside doors, stair ends. */
function unreachable(w: VoxelWorld, r: ResolvedInterior): string[] {
  const bad: string[] = [];
  for (const f of r.floors) {
    const y = f.level.y;
    const must = new Map<string, string>();
    // Outside doors: a door block next to the floor with no floor on its other side.
    for (const c of f.level.cells) {
      const [x, z] = unck(c);
      for (const [dx, dz] of SIDE) {
        const s = w.get(x + dx, y, z + dz) ?? '';
        if (/_door\[/.test(s) && !/trapdoor/.test(s) && !f.level.cells.has(ck(x + 2 * dx, z + 2 * dz)) && open(w, x, y, z)) must.set(c, `door ${x + dx},${z + dz}`);
      }
    }
    for (const s of f.up) for (const c of s.lowerKeep) must.set(c, `stairs up (${s.spec.kind})`);
    for (const s of f.down) for (const c of s.upperKeep) must.set(c, `stairs from below`);
    // Walk: floor cells you can stand in, through doors in partitions.
    const walk = (c: string) => {
      const [x, z] = unck(c);
      return (f.level.cells.has(c) || f.doors.has(c)) && !f.noWalk.has(c) && open(w, x, y, z);
    };
    const starts = [...must.keys()].filter(walk);
    const missing = [...must.entries()].filter(([c]) => !walk(c));
    for (const [c, what] of missing) {
      // A ladder's own cell, or a stair end on a step: fine if a free cell is next to it.
      const [x, z] = unck(c);
      if (!SIDE.some(([dx, dz]) => walk(ck(x + dx, z + dz)))) bad.push(`${f.level.name}: ${what} at ${c} is blocked`);
    }
    if (!starts.length) continue;
    const seen = new Set([starts[0]]);
    const q = [starts[0]];
    while (q.length) {
      const [x, z] = unck(q.pop()!);
      for (const [dx, dz] of SIDE) {
        const n = ck(x + dx, z + dz);
        if (!seen.has(n) && walk(n)) {
          seen.add(n);
          q.push(n);
        }
      }
    }
    for (const [c, what] of must) {
      const [x, z] = unck(c);
      if (!seen.has(c) && !SIDE.some(([dx, dz]) => seen.has(ck(x + dx, z + dz)))) bad.push(`${f.level.name}: can't get from ${must.get(starts[0])} to ${what} (${c})`);
    }
  }
  return bad;
}

function build(shapes: Shape[]) {
  const b = new SceneBuilder();
  const res = b.build({ version: 1, name: '', shapes, edits: {} }, pal);
  return { b, w: res.world };
}

/** A house with extra outside doors added on the ground floor (as with the Doors tool). */
function withDoors(s: HouseShape, doors: [number, number][]): HouseShape {
  const { b } = build([s]);
  const fp = JSON.parse(JSON.stringify(b.interiorOf(s.id)!.floors[0].plan)) as FloorPlan;
  fp.mode = 'custom';
  fp.doors.push(...doors);
  return { ...s, interior: { enabled: true, density: s.interior?.density ?? 'cozy', floors: [fp] } };
}

describe('turrets', () => {
  it('carry the floors of the house through them, on every storey above their base', () => {
    for (const level of [1, 2]) {
      for (const at of [0, 5]) {
        for (const radius of [1, 2, 3]) {
          const s = house('h', { seed: 4, floors: 3, features: [defaultFeature('turret', { side: 'south', at, level, radius })] });
          const { b, w } = build([s]);
          const r = b.interiorOf('h')!;
          const cx = at;
          const cz = 9;
          const holes = new Set(r.floors.flatMap((f) => f.up.flatMap((st) => st.holes.map(([x, , z]) => `${x},${z},${f.level.index + 1}`))));
          for (const l of r.levels.slice(level - 1)) {
            for (let dx = -radius + 1; dx < radius; dx++) {
              for (let dz = -radius + 1; dz < radius; dz++) {
                if (dx * dx + dz * dz >= (radius - 0.5) ** 2) continue;
                const [x, z] = [cx + dx, cz + dz];
                if (holes.has(`${x},${z},${l.index}`)) continue;
                expect(w.has(x, l.y - 1, z) || w.has(x, l.y, z), `${l.name} ${x},${z} (level ${level}, at ${at}, r ${radius})`).toBe(true);
              }
            }
          }
        }
      }
    }
  });
});

describe('paths through interiors', () => {
  it('joins every outside door and stair end, with back and side doors added', () => {
    const bad: string[] = [];
    for (let seed = 1; seed <= 24; seed++) {
      const w = 8 + (seed % 9);
      const d = 7 + (seed % 6);
      const s = house('h', { seed, x1: w - 1, z1: d - 1, floors: 1 + (seed % 3), density: undefined } as Partial<HouseShape>);
      const mid = Math.floor(w / 2) + (seed % 3) - 1;
      // Back door opposite the front door, and a side door.
      for (const doors of [[[mid, 0]], [[0, Math.floor(d / 2)]], [[mid, 0], [w - 1, Math.floor(d / 2) - 1]]] as [number, number][][]) {
        const h = withDoors(s, doors);
        const { b, w: world } = build([h]);
        for (const m of unreachable(world, b.interiorOf('h')!)) bad.push(`seed ${seed} ${w}x${d} doors ${JSON.stringify(doors)}: ${m}`);
      }
    }
    console.log(bad.slice(0, 20).join('\n'), `\n${bad.length} problems`);
    expect(bad).toEqual([]);
  });

  it('joins everything up with features and merged buildings', () => {
    const bad: string[] = [];
    for (let seed = 1; seed <= 6; seed++) {
      const scenes: [string, Shape[]][] = [
        ['lean-to with door', [house('h', { seed, features: [defaultFeature('leanTo', { side: 'east', at: 4, door: true })] })]],
        ['turret + balcony + bay', [house('h', { seed, floors: 3, features: [defaultFeature('turret', { side: 'north', at: 0, level: 2 }), defaultFeature('balcony', { side: 'west', at: 4, level: 2 }), defaultFeature('bay', { side: 'south', at: 3, level: 1 })] })]],
        ['ground turret', [house('h', { seed, floors: 2, features: [defaultFeature('turret', { side: 'south', at: 6, level: 1, radius: 3 })] })]],
        ['L', [house('h', { seed, x1: 14, z1: 7 }), house('b', { seed: seed + 9, x0: 0, x1: 7, z0: 0, z1: 16, floors: 1, doorSide: 'west' })]],
        ['tower', [house('h', { seed }), { ...(defaultsFor('tower', PRESET_PALETTES[1].id) as TowerShape), id: 't', seed, cx: 12, cz: 9, radius: 4, height: 14 }]],
      ];
      for (const [name, shapes] of scenes) {
        const { b, w } = build(shapes);
        for (const s of shapes) for (const m of unreachable(w, b.interiorOf(s.id)!)) bad.push(`${name} ${seed} (${s.id}): ${m}`);
      }
    }
    console.log(bad.slice(0, 20).join('\n'), `\n${bad.length} problems`);
    expect(bad).toEqual([]);
  });
});
