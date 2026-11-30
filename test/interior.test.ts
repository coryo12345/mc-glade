import { describe, expect, it } from 'vitest';
import { PRESET_PALETTES } from '../src/core/palette';
import { type Input, Player, worldShapes } from '../src/core/player';
import { packKey, type VoxelWorld } from '../src/core/voxels';
import { defaultFeature } from '../src/gen/features';
import type { ResolvedFloor, ResolvedInterior } from '../src/gen/interior/layout';
import { normalizeInterior } from '../src/gen/interior/plan';
import { ck, unck } from '../src/gen/interior/space';
import { SceneBuilder } from '../src/gen/scene';
import { defaultsFor, type HouseShape, type Shape, type TowerShape } from '../src/gen/shapes';

const pal = new Map(PRESET_PALETTES.map((p) => [p.id, p]));
const P0 = PRESET_PALETTES[0].id;

const house = (over: Partial<HouseShape> = {}): HouseShape => ({ ...(defaultsFor('house', P0) as HouseShape), id: 'h', seed: 5, x0: 0, z0: 0, x1: 12, z1: 9, floors: 2, ...over });
const tower = (over: Partial<TowerShape> = {}): TowerShape => ({ ...(defaultsFor('tower', PRESET_PALETTES[1].id) as TowerShape), id: 'h', seed: 3, cx: 0, cz: 0, radius: 4, height: 18, ...over });

function build(shapes: Shape[]) {
  const b = new SceneBuilder();
  const res = b.build({ version: 1, name: '', shapes, edits: {} }, pal);
  return { b, res, r: b.interiorOf(shapes[0].id)! };
}

/** Rooms reachable through doors from the floor's entrances (or stair ends). */
function unreachable(f: ResolvedFloor): number {
  const adj = new Map<number, Set<number>>();
  // Open joins between rooms (no wall) count like doors.
  const ways: [string, { exterior: boolean; facing: 'north' | 'south' | 'east' | 'west' }][] = [
    ...[...f.doors].map(([c, d]) => [c, d] as [string, { exterior: boolean; facing: 'north' | 'south' | 'east' | 'west' }]),
    ...[...f.joins.keys()].map((c) => {
      const [x, z] = unck(c);
      const facing = f.roomOf.has(ck(x, z + 1)) && f.roomOf.has(ck(x, z - 1)) ? 'south' : 'east';
      return [c, { exterior: false, facing }] as [string, { exterior: boolean; facing: 'north' | 'south' | 'east' | 'west' }];
    }),
  ];
  for (const [c, d] of ways) {
    if (d.exterior) continue;
    const dir = d.facing;
    const back = { north: 'south', south: 'north', east: 'west', west: 'east' } as const;
    const [x, z] = unck(c);
    const v = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] }[dir];
    const a = f.roomOf.get(ck(x + v[0], z + v[1]));
    const bv = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] }[back[dir]];
    const b2 = f.roomOf.get(ck(x + bv[0], z + bv[1]));
    if (a === undefined || b2 === undefined) continue;
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b2)) adj.set(b2, new Set());
    adj.get(a)!.add(b2);
    adj.get(b2)!.add(a);
  }
  const roots = new Set<number>();
  for (const c of [...f.entrances, ...f.keep]) {
    const r = f.roomOf.get(c);
    if (r !== undefined && (f.level.index === 0 ? f.entrances.has(c) : f.down.some((s) => s.upperKeep.has(c)))) roots.add(r);
  }
  if (!roots.size) return 0;
  const seen = new Set(roots);
  const q = [...roots];
  while (q.length) for (const n of adj.get(q.pop()!) ?? []) if (!seen.has(n)) (seen.add(n), q.push(n));
  return f.rooms.filter((r) => r.cells.length >= 2 && !seen.has(r.id)).length;
}

const idle: Input = { forward: 0, strafe: 0, jump: false, sneak: false, sprint: false };

/** Walk a player up every way between floors: they should end up on the floor above. */
function climbAll(world: VoxelWorld, r: ResolvedInterior): string[] {
  const bad: string[] = [];
  const get = (x: number, y: number, z: number) => world.get(x, y, z);
  for (const f of r.floors) {
    for (const s of f.up) {
      const up = r.levels[f.level.index + 1];
      const p = new Player(worldShapes(get, -0.2), get);
      const [ax, az] = unck([...s.lowerKeep][0]);
      p.placeAt(ax + 0.5, f.level.y, az + 0.5);
      p.tick(idle);
      const target = unck([...s.upperKeep][0]);
      const yawTo = (tx: number, tz: number) => (Math.atan2(-(tx + 0.5 - p.x), tz + 0.5 - p.z) * 180) / Math.PI;
      for (let t = 0; t < 400 && !(p.y > up.y - 0.07 && Math.floor(p.x) === target[0] && Math.floor(p.z) === target[1]); t++) {
        // Head for the next step, or (on a ladder) climb, then step off at the top.
        let goal: [number, number] = target;
        if (s.spec.kind === 'straight' || s.spec.kind === 'spiral') {
          const steps = s.steps.filter((st) => !st.top);
          const next = steps.find((st) => st.y >= Math.round(p.y) && !(Math.floor(p.x) === st.x && Math.floor(p.z) === st.z && st.y + 1 <= p.y + 0.01));
          if (next && p.y < up.y - 0.01) goal = [next.x, next.z];
        } else if (p.y < up.y - 0.3) {
          const l = s.ladders[0];
          const v = { north: [0, 1], south: [0, -1], east: [-1, 0], west: [1, 0] }[l.facing];
          goal = [l.x + v[0], l.z + v[1]];
        }
        p.yaw = yawTo(goal[0], goal[1]);
        p.tick({ ...idle, forward: 1, jump: s.spec.kind === 'ladder' && p.y < up.y - 0.3 && false });
      }
      // (Upstairs there may be a carpet to stand on, or the next flight of a spiral.)
      if (p.y < up.y - 0.07) bad.push(`${f.level.name} ${s.spec.kind}: stuck at y=${p.y.toFixed(2)} (want ${up.y}) at ${p.x.toFixed(1)},${p.z.toFixed(1)}`);
    }
  }
  return bad;
}

describe('interiors', () => {
  it('furnishes a two-storey house with rooms, doors and a way up each floor', () => {
    const { r, res } = build([house()]);
    expect(r.levels.map((l) => l.name)).toEqual(['Ground floor', 'Floor 2', 'Attic']);
    for (const f of r.floors.slice(0, -1)) expect(f.up.length).toBe(1);
    for (const f of r.floors) expect(unreachable(f)).toBe(0);
    // Furniture, beds and lamps went in.
    const states = [...res.world.counts().keys()].join(' ');
    expect(states).toMatch(/_bed\[/);
    expect(states).toMatch(/lantern\[hanging=true/);
    // Stair holes are cut: the block above the top step is gone.
    const st = r.floors[0].up[0];
    for (const [x, y, z] of st.holes) expect(res.world.get(x, y, z) ?? '').toMatch(/^$|stairs|ladder/);
  });

  it('can climb every generated staircase, ladder and spiral', () => {
    const cases: Shape[] = [
      house(),
      house({ floors: 3, floorHeight: 5, seed: 9 }),
      house({ floors: 2, jetty: true, seed: 11 }),
      tower(),
      tower({ radius: 3, height: 20, seed: 8 }),
    ];
    for (const s of cases) {
      const { r, res } = build([s]);
      expect(climbAll(res.world, r), JSON.stringify({ kind: s.kind, seed: s.seed })).toEqual([]);
    }
  });

  it('does not change the shell, and nothing goes in when it is switched off', () => {
    const off = house({ interior: { ...normalizeInterior(null), enabled: false } });
    const on = house();
    const a = build([off]).res.world;
    const b = build([on]).res.world;
    // Every outside wall block is the same with or without furniture (bar doors and stair holes).
    let differ = 0;
    for (const [k, id] of a.blocks) if (b.blocks.get(k) !== id && b.blocks.has(k)) differ++;
    expect(differ).toBeLessThan(20);
    expect(b.size).toBeGreaterThan(a.size + 60);
  });

  it('keeps user walls, doors, room types and stairs', () => {
    const s = house({ floors: 2 });
    const { r } = build([s]);
    const R = r.levels[1].y - r.levels[0].y;
    s.interior = {
      enabled: true,
      density: 'cozy',
      floors: [
        {
          mode: 'custom',
          seed: 1,
          // A wall across the house at x = 4 with a door in it, and stairs along the north wall.
          walls: Array.from({ length: 8 }, (_, i) => [4, i + 1] as [number, number]),
          doors: [[4, 5]],
          rooms: [
            { x: 2, z: 6, type: 'library' },
            { x: 8, z: 6, type: 'kitchen' },
          ],
          stairs: [{ kind: 'straight', x: 6, z: 1, dir: 'east' }],
        },
      ],
    };
    const { r: r2 } = build([s]);
    const f = r2.floors[0];
    expect(f.walls.size).toBe(8);
    expect([...f.doors.keys()]).toContain('4,5');
    expect(f.rooms.map((x) => x.type).sort()).toEqual(['kitchen', 'library']);
    expect(f.up[0].spec).toEqual({ kind: 'straight', x: 6, z: 1, dir: 'east' });
    expect(f.up[0].steps.filter((st) => !st.top)).toHaveLength(R);
    // The floor above (automatic) keeps clear of the stair opening.
    for (const c of f.up[0].upperUsed) expect(r2.floors[1].walls.has(c)).toBe(false);
  });

  it('handles every kind of building without errors, and keeps rooms reachable', () => {
    let rooms = 0;
    let stuck = 0;
    let missingStairs = 0;
    const t0 = performance.now();
    let n = 0;
    for (const [w, d] of [[5, 5], [7, 6], [9, 7], [12, 9], [16, 11], [21, 14]]) {
      for (const floors of [1, 2, 3]) {
        for (const roof of ['gable', 'hip', 'flat', 'shed'] as const) {
          for (const fh of [3, 4, 6]) {
            const seed = n * 7 + 1;
            const features = n % 3 === 0 ? [defaultFeature('bay', { side: 'east', at: 2, level: 1 }), defaultFeature('porch', { side: 'south', at: 2 })] : [];
            const s = house({ x1: w - 1, z1: d - 1, floors, roof, floorHeight: fh, seed, jetty: floors > 1 && n % 4 === 0, chimney: n % 2 === 0, features });
            const { r } = build([s]);
            n++;
            for (const f of r.floors) {
              rooms += f.rooms.length;
              stuck += unreachable(f);
              if (f.level.index < r.floors.length - 1 && !f.up.length) {
                missingStairs++;
                console.log('no way up', JSON.stringify({ w, d, floors, roof, fh, jetty: s.jetty, level: f.level.name, cells: f.level.cells.size, up: r.levels[f.level.index + 1].cells.size, rise: r.levels[f.level.index + 1].y - f.level.y }));
              }
            }
          }
        }
      }
    }
    for (const radius of [2, 3, 4, 6, 8]) {
      for (const height of [8, 14, 24]) {
        const { r } = build([tower({ radius, height, seed: radius * height })]);
        n++;
        for (const f of r.floors) {
          stuck += unreachable(f);
          if (f.level.index < r.floors.length - 1 && !f.up.length) missingStairs++;
        }
      }
    }
    const ms = (performance.now() - t0) / n;
    console.log(`${n} buildings, ${rooms} rooms, ${stuck} cut off, ${missingStairs} floors without a way up, ${ms.toFixed(1)} ms each`);
    expect(stuck).toBe(0);
    expect(missingStairs).toBeLessThan(n * 0.05);
  });

  it('keeps the opening between joined buildings walkable', () => {
    const free = (w: VoxelWorld, x: number, z: number) => [0, 1].every((dy) => /^$|carpet|pressure_plate|_door\[|ladder|hanging=true/.test(w.get(x, dy, z) ?? ''));
    for (let seed = 1; seed <= 12; seed++) {
      const a = house({ id: 'a', x1: 8, z1: 6, floors: 1, seed });
      const b = house({ id: 'b', x0: 8, x1: 16, z1: 6, floors: 1, seed: seed + 50, door: false });
      const w = build([a, b]).res.world;
      // Walk from the first house into the second through the knocked-through wall.
      const start = [...Array(7).keys()].map((i) => [1 + i, 3]).find(([x, z]) => free(w, x, z))!;
      const seen = new Set([start.join(',')]);
      const q = [start];
      let crossed = false;
      while (q.length && !crossed) {
        const [x, z] = q.pop()!;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const [nx, nz] = [x + dx, z + dz];
          if (nx < 1 || nx > 15 || nz < 1 || nz > 5 || seen.has(`${nx},${nz}`) || !free(w, nx, nz)) continue;
          if (nx > 8) crossed = true;
          seen.add(`${nx},${nz}`);
          q.push([nx, nz]);
        }
      }
      expect(crossed, `seed ${seed}`).toBe(true);
    }
  });

  it('places user doors in outside walls', () => {
    const s = house({ floors: 1 });
    s.interior = { enabled: true, density: 'cozy', floors: [{ mode: 'custom', seed: 1, walls: [], doors: [[0, 4]], rooms: [], stairs: [] }] };
    const { res, r } = build([s]);
    expect(res.world.get(0, 0, 4)).toMatch(/_door\[.*half=lower/);
    expect(r.floors[0].entrances.has('1,4')).toBe(true);
    expect(res.world.blocks.has(packKey(0, 1, 4))).toBe(true);
  });
});
