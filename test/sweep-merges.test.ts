import fs from 'node:fs';
import { it } from 'vitest';
import { PRESET_PALETTES } from '../src/core/palette';
import { defaultsFor, type HouseShape, type Shape } from '../src/gen/shapes';
import { leaks } from './leak';
const pid = PRESET_PALETTES[0].id;
it.skipIf(!process.env.SWEEP)('merge leak sweep', { timeout: 900000 }, () => {
  const cnt = new Map<string, number>();
  const ex: string[] = [];
  let total = 0;
  const H = (id: string, o: Partial<HouseShape>) => ({ ...(defaultsFor('house', pid) as HouseShape), id, seed: 2, details: 'plain', chimney: false, door: false, ...o }) as Shape;
  const T = (id: string, cx: number, cz: number, radius: number, height: number, roof: string) => ({ ...(defaultsFor('tower', pid) as Shape), id, cx, cz, radius, height, roof, door: false, details: false }) as Shape;
  for (const ra of ['gable', 'hip', 'flat', 'shed'] as const)
    for (const rb of ['gable', 'hip', 'flat', 'shed', 'tower'] as const)
      for (const fa of [1, 2]) for (const fb of [1, 2, 3]) for (const ax of ['x', 'z'] as const)
        for (const [dx, dz] of [[10, 0], [11, 0], [9, 0], [5, 3], [0, 7], [0, 8], [4, -4], [8, 6], [-3, 2]]) {
          const a = H('a', { x0: 0, z0: 0, x1: 10, z1: 7, floors: fa, roof: ra, roofAxis: ax });
          const b = rb === 'tower' ? T('b', dx + 2, dz + 3, 3, 4 * fb + 4, 'cone') : H('b', { x0: dx, z0: dz, x1: dx + 8, z1: dz + 6, floors: fb, roof: rb, roofAxis: ax === 'x' ? 'z' : 'x' });
          for (const order of [[a, b], [b, a]]) {
            total++;
            const l = leaks(order);
            if (l.length) {
              const key = `${ra}+${rb}`;
              cnt.set(key, (cnt.get(key) ?? 0) + 1);
              if (ex.filter((e) => e.startsWith(key)).length < 3) ex.push(`${key} fa=${fa} fb=${fb} ax=${ax} off=${dx},${dz} first=${order[0].id}: ${l.length} ${JSON.stringify(l.slice(0, 4))}`);
            }
          }
        }
  fs.writeFileSync('sweep-merges.txt', `${total} cases\n` + [...cnt].map(([k, v]) => `${k}: ${v}`).join('\n') + '\n---\n' + ex.join('\n'));
});
