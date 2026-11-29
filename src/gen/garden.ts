import { withProps } from '../core/blockstate';
import { hash3, rand3, valueNoise2 } from '../core/rng';
import type { GenContext } from './context';
import { FLOWERS, groundCover, softDouble, standing, TALL_FLOWERS } from './decor';
import { clamp, type GardenShape } from './shapes';

const mc = (n: string) => `minecraft:${n}`;
const WATER = 'minecraft:water[level=0]';

export function genGarden(s: GardenShape, g: GenContext): void {
  const r = clamp(s.radius, 1, 16);
  switch (s.style) {
    case 'farm':
      return farm(s, g, r);
    case 'pond':
      return pond(s, g, r);
    case 'flowers':
      return flowerBed(s, g, r);
    default:
      return meadow(s, g, r);
  }
}

/** Cells of a disk with a soft, noisy rim. `t` is 0 at the centre and ~1 at the rim. */
function* organicDisk(cx: number, cz: number, r: number, seed: number): Generator<{ x: number; z: number; t: number }> {
  const R = Math.ceil(r) + 2;
  for (let dx = -R; dx <= R; dx++) {
    for (let dz = -R; dz <= R; dz++) {
      const x = cx + dx;
      const z = cz + dz;
      const edge = r * (0.8 + 0.4 * valueNoise2(x, z, 3.5, seed + 11)) + 0.5;
      const t = Math.hypot(dx, dz) / edge;
      if (t <= 1) yield { x, z, t };
    }
  }
}

function meadow(s: GardenShape, g: GenContext, r: number): void {
  const by = s.baseY;
  for (const { x, z, t } of organicDisk(s.cx, s.cz, r, s.seed)) {
    if (t > 0.65 && rand3(x, by, z, s.seed) < (t - 0.65) * 2.5) continue;
    groundCover(g, x, by, z, 0.35);
  }
  g.out.fx.push({ kind: 'fireflies', x: s.cx + 0.5, y: by + 1, z: s.cz + 0.5, r });
}

function flowerBed(s: GardenShape, g: GenContext, r: number): void {
  const by = s.baseY;
  const seed = s.seed;
  // A handful of flower types per bed, laid out in soft drifts.
  const kinds = [0, 1, 2, 3].map((i) => FLOWERS[hash3(i, 0, 0, seed) % FLOWERS.length]);
  for (const { x, z, t } of organicDisk(s.cx, s.cz, r, seed)) {
    const rr = rand3(x, by, z, seed + 1);
    if (rr > 0.9 - t * 0.3) continue;
    if (t < 0.5 && rr < 0.12) {
      softDouble(g, TALL_FLOWERS[hash3(x, 1, z, seed) % TALL_FLOWERS.length], x, by, z);
      continue;
    }
    const drift = Math.floor(valueNoise2(x, z, 3, seed + 5) * kinds.length * 0.999);
    if (rr < 0.08) g.soft(x, by, z, mc('short_grass'));
    else g.soft(x, by, z, kinds[drift]);
  }
  g.out.fx.push({ kind: 'fireflies', x: s.cx + 0.5, y: by + 1, z: s.cz + 0.5, r });
}

const CROPS = [
  withProps(mc('wheat'), { age: '7' }),
  withProps(mc('carrots'), { age: '7' }),
  withProps(mc('potatoes'), { age: '7' }),
  withProps(mc('beetroots'), { age: '3' }),
];

/** Square crop field: log border, hydrated farmland, water channels and crops in bands. */
function farm(s: GardenShape, g: GenContext, r: number): void {
  const by = s.baseY;
  const R = Math.max(2, r);
  for (let dx = -R; dx <= R; dx++) {
    for (let dz = -R; dz <= R; dz++) {
      const x = s.cx + dx;
      const z = s.cz + dz;
      const borderX = Math.abs(dx) === R;
      const borderZ = Math.abs(dz) === R;
      if (borderX || borderZ) {
        const axis = borderX && borderZ ? 'y' : borderZ ? 'x' : 'z';
        g.set(x, by - 1, z, g.oriented('log', x, by - 1, z, 'minecraft:oak_log', axis));
        continue;
      }
      // Water every 9 columns keeps all farmland hydrated (range 4).
      if (dx % 9 === 0) {
        g.set(x, by - 1, z, WATER);
        g.clear(x, by, z);
        continue;
      }
      g.set(x, by - 1, z, withProps(mc('farmland'), { moisture: '7' }));
      const band = Math.floor((dz + R) / 3);
      const crop = CROPS[hash3(band, Math.sign(dx), 0, s.seed) % CROPS.length];
      if (rand3(x, by, z, s.seed) < 0.94) g.set(x, by, z, crop);
      else g.clear(x, by, z);
    }
  }
  // A composter and a lantern on the corner posts.
  g.set(s.cx - R, by, s.cz - R, withProps(mc('composter'), { level: '0' }));
  g.set(s.cx + R, by, s.cz + R, standing(g.role('light', s.cx + R, by, s.cz + R, mc('lantern'))));
}

/** Natural pond: shallow rim, deeper middle, sandy/gravel bed, lily pads, reeds and grass. */
function pond(s: GardenShape, g: GenContext, r: number): void {
  const by = s.baseY;
  const seed = s.seed;
  const water = new Set<string>();
  for (const { x, z, t } of organicDisk(s.cx, s.cz, Math.max(1.5, r), seed)) {
    water.add(`${x},${z}`);
    const deep = r >= 3 && t < 0.55;
    const bedY = deep ? by - 3 : by - 2;
    const bed = [mc('sand'), mc('gravel'), mc('clay'), mc('sand')][hash3(x, bedY, z, seed) % 4];
    g.set(x, bedY, z, bed);
    g.set(x, by - 1, z, WATER);
    if (deep) g.set(x, by - 2, z, rand3(x, by - 2, z, seed) < 0.3 ? mc('seagrass') : WATER);
    g.clear(x, by, z);
    if (rand3(x, by, z, seed + 2) < 0.09) g.set(x, by, z, mc('lily_pad'));
  }
  // Banks: every cell touching the water gets a natural edge block, with reeds and grass on top.
  const isWater = (x: number, z: number) => water.has(`${x},${z}`);
  for (const key of water) {
    const [wx, wz] = key.split(',').map(Number);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const x = wx + dx;
        const z = wz + dz;
        if (isWater(x, z) || !g.isFree(x, by - 1, z)) continue;
        const touches = isWater(x + 1, z) || isWater(x - 1, z) || isWater(x, z + 1) || isWater(x, z - 1);
        const rr = rand3(x, by, z, seed + 4);
        const cane = touches && rr < 0.18;
        const edge = cane ? mc('sand') : [mc('grass_block'), mc('sand'), mc('gravel'), mc('mud'), mc('grass_block')][hash3(x, by, z, seed) % 5];
        g.soft(x, by - 1, z, withProps(edge, edge.endsWith('grass_block') ? { snowy: 'false' } : {}));
        if (cane) {
          const hgt = 1 + (hash3(x, 2, z, seed) % 3);
          for (let i = 0; i < hgt; i++) g.soft(x, by + i, z, withProps(mc('sugar_cane'), { age: '0' }));
        } else if (rr < 0.6) groundCover(g, x, by, z, 0.2);
      }
    }
  }
  g.out.fx.push({ kind: 'fireflies', x: s.cx + 0.5, y: by + 1, z: s.cz + 0.5, r: r + 1 });
}

