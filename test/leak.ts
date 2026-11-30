import { PRESET_PALETTES } from '../src/core/palette';
import { packKey, unpackKey } from '../src/core/voxels';
import { emptyScene, generateParts, SceneBuilder } from '../src/gen/scene';
import type { Shape } from '../src/gen/shapes';

const pal = PRESET_PALETTES[0];
const palettes = new Map(PRESET_PALETTES.map((p) => [p.id, p]));

/** Interior cells (empty) that outside air can reach. */
export function leaks(shapes: Shape[]): [number, number, number][] {
  const { world } = new SceneBuilder().build({ ...emptyScene(), shapes }, palettes);
  const interior = new Set<number>();
  for (const s of shapes) for (const p of generateParts(s, pal)) for (const k of p.out.interior) interior.add(k);
  const b = world.bounds()!;
  const [x0, y0, z0] = b.min.map((v) => v - 1);
  const [x1, y1, z1] = b.max.map((v) => v + 1);
  const seen = new Set<number>();
  const q: number[] = [];
  const push = (x: number, y: number, z: number) => {
    if (x < x0 || x > x1 || y < y0 || y > y1 || z < z0 || z > z1) return;
    const k = packKey(x, y, z);
    if (seen.has(k) || world.blocks.has(k) || interior.has(k)) return;
    seen.add(k);
    q.push(k);
  };
  for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) push(x, y1, z);
  const out: [number, number, number][] = [];
  while (q.length) {
    const [x, y, z] = unpackKey(q.pop()!);
    for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
      const n = packKey(x + dx, y + dy, z + dz);
      if (interior.has(n) && !world.blocks.has(n)) out.push([x + dx, y + dy, z + dz]);
      push(x + dx, y + dy, z + dz);
    }
  }
  return out;
}

