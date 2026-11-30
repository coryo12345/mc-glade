import fs from 'node:fs';
import { it } from 'vitest';
import { PRESET_PALETTES } from '../src/core/palette';
import { defaultFeature, FEATURE_KINDS, type FeatureKind } from '../src/gen/features';
import { defaultsFor, type HouseShape, type Shape } from '../src/gen/shapes';
import { leaks } from './leak';
const pid = PRESET_PALETTES[0].id;
it.skipIf(!process.env.SWEEP)('feature leak sweep', { timeout: 900000 }, () => {
  const cnt = new Map<string, number>();
  const ex: string[] = [];
  let total = 0;
  const kinds = FEATURE_KINDS.map((k) => k.id);
  for (const kind of kinds as FeatureKind[]) {
    for (const host of ['house', 'tower'] as const) {
      if (!FEATURE_KINDS.find((k) => k.id === kind)!.hosts.includes(host)) continue;
      const roofs = host === 'house' ? (['gable', 'hip', 'shed', 'flat'] as const) : (['cone', 'crenellated'] as const);
      for (const roof of roofs) for (const floors of host === 'house' ? [1, 2, 3] : [1]) for (const jetty of host === 'house' ? [false, true] : [false])
        for (const side of ['north', 'east', 'south', 'west'] as const) for (const at of [0, 2, 5, 9]) for (const level of [1, 2, 3]) {
          if (jetty && floors < 2) continue;
          const f = defaultFeature(kind, { side, at, level, width: kind === 'turret' ? 3 : 5, depth: 3, radius: 2, height: kind === 'gallery' ? 8 : 4 });
          const s: Shape = host === 'house'
            ? ({ ...(defaultsFor('house', pid) as HouseShape), id: 'h', seed: 2, x0: 0, z0: 0, x1: 10, z1: 7, floors, jetty, roof: roof as HouseShape['roof'], details: 'cozy', chimney: false, features: [f] } as Shape)
            : ({ ...(defaultsFor('tower', pid) as Shape), id: 'h', cx: 0, cz: 0, radius: 4, height: 16, roof, features: [f] } as Shape);
          total++;
          const l = leaks([s]);
          if (l.length) {
            const key = `${kind} on ${host} ${roof}${jetty ? ' jetty' : ''}`;
            cnt.set(key, (cnt.get(key) ?? 0) + 1);
            if (ex.filter((e) => e.startsWith(key)).length < 2) ex.push(`${key} fl=${floors} ${side}@${at} L${level}: ${JSON.stringify(l.slice(0, 4))}`);
          }
        }
    }
  }
  fs.writeFileSync('sweep-features.txt', `${total} cases\n` + [...cnt].map(([k, v]) => `${k}: ${v}`).join('\n') + '\n---\n' + ex.join('\n'));
});
