import { expect, it } from 'vitest';
import { PRESET_PALETTES } from '../src/core/palette';
import { defaultFeature, FEATURE_KINDS } from '../src/gen/features';
import { SceneBuilder } from '../src/gen/scene';
import { defaultsFor, type HouseShape, type Shape, type TowerShape } from '../src/gen/shapes';
import { demoScene } from '../src/gen/demo';
const pal = new Map(PRESET_PALETTES.map((p) => [p.id, p]));
const isRail = (s: string | undefined) => !!s && /(_fence|_wall)\[|(_fence|_wall)$/.test(s) && !/sign|banner|torch|fan|head|skull|gate/.test(s);
const joins = (s: string | undefined) => !!s && !/air/.test(s);
// (Table legs: a fence with a cloth or plate on top.)
const isTable = (above: string | undefined) => !!above && /carpet|pressure_plate/.test(above);
// Fences and stone walls only join side to side: two that touch only at a corner leave a gap.
it('never leaves fences or walls touching only diagonally', () => {
  const all: string[] = [];
  const scenes: [string, Shape[]][] = [['demo', demoScene().shapes]];
  for (const k of FEATURE_KINDS) for (const side of ['south', 'east'] as const) {
    const host = k.hosts.includes('house')
      ? ({ ...(defaultsFor('house', PRESET_PALETTES[1].id) as HouseShape), id: 'h', seed: 137, x1: 12, z1: 9, floors: 2, features: [defaultFeature(k.id, { side, at: 3, level: k.id === 'balcony' || k.id === 'turret' ? 2 : 1 })] } as Shape)
      : ({ ...(defaultsFor('tower', PRESET_PALETTES[1].id) as TowerShape), id: 'h', seed: 137, radius: 4, height: 16, features: [defaultFeature(k.id, { side })] } as Shape);
    scenes.push([`${k.id} ${side}`, [host]]);
  }
  for (let seed = 1; seed < 8; seed++) scenes.push([`house ${seed}`, [{ ...(defaultsFor('house', PRESET_PALETTES[0].id) as HouseShape), id: 'h', seed, x1: 14, z1: 10, floors: 3 } as Shape]]);
  for (const [name, shapes] of scenes) {
    const w = new SceneBuilder().build({ version: 1, name: '', shapes, edits: {} }, pal).world;
    const found: string[] = [];
    w.forEach((x, y, z, s) => {
      if (!isRail(s) || isTable(w.get(x, y + 1, z))) return;
      for (const [dx, dz] of [[1, 1], [1, -1]]) {
        const o = w.get(x + dx, y, z + dz);
        if (!isRail(o) || isTable(w.get(x + dx, y + 1, z + dz))) continue;
        if (joins(w.get(x + dx, y, z)) || joins(w.get(x, y, z + dz))) continue;
        found.push(`${x},${y},${z} ${s.replace(/\[.*/, '')} ~ ${x + dx},${z + dz}`);
      }
    });
    for (const f of found) all.push(`${name}: ${f}`);
  }
  expect(all).toEqual([]);
});
