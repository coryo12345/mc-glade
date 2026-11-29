import { withProps } from '../core/blockstate';
import { rand3, valueNoise2 } from '../core/rng';
import type { GenContext } from './context';
import { polylineCells } from './lines';
import { clamp, type PathShape, type TreeShape, type WallShape } from './shapes';

const leafState = (s: string) => withProps(s, { persistent: 'true', waterlogged: 'false' });

export function genWall(s: WallShape, g: GenContext): void {
  if (s.points.length === 0) return;
  const t = clamp(s.thickness, 1, 6);
  const h = clamp(s.height, 1, 64);
  const by = s.baseY;
  const cells = polylineCells(s.points, t);
  const isEdge = (x: number, z: number) =>
    !cells.has(`${x + 1},${z}`) || !cells.has(`${x - 1},${z}`) || !cells.has(`${x},${z + 1}`) || !cells.has(`${x},${z - 1}`);

  if (s.style === 'fence') {
    for (const { x, z } of cells.values()) g.set(x, by, z, g.role('fence', x, by, z, 'minecraft:oak_fence'));
    if (s.posts) {
      for (const [x, z] of s.points) {
        g.set(x, by, z, g.oriented('log', x, by, z, 'minecraft:oak_log', 'y'));
        g.set(x, by + 1, z, g.role('light', x, by + 1, z, 'minecraft:lantern'));
      }
    }
    return;
  }

  if (s.style === 'hedge') {
    for (const { x, z } of cells.values()) {
      for (let yy = 0; yy < h; yy++) {
        if (yy === h - 1 && h > 1 && rand3(x, by + yy, z, s.seed) < 0.3) continue;
        g.set(x, by + yy, z, leafState(g.role('leaves', x, by + yy, z, 'minecraft:oak_leaves')));
      }
    }
    return;
  }

  // Stone wall.
  for (const { x, z } of cells.values()) {
    g.set(x, by - 1, z, g.role('foundation', x, by - 1, z, 'minecraft:cobblestone'));
    for (let yy = 0; yy < h; yy++) {
      const y = by + yy;
      const role = yy === 0 ? 'foundation' : yy === h - 1 && h > 2 ? 'trim' : 'wall';
      g.set(x, y, z, g.role(role, x, y, z, 'minecraft:stone_bricks'));
    }
    if (s.crenellations && isEdge(x, z) && (x + z) % 2 === 0) {
      g.set(x, by + h, z, g.role('wall', x, by + h, z, 'minecraft:stone_bricks'));
    }
  }
  if (s.posts) {
    const r = Math.ceil(t / 2);
    for (const [px, pz] of s.points) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          const x = px + dx;
          const z = pz + dz;
          g.set(x, by - 1, z, g.role('foundation', x, by - 1, z, 'minecraft:cobblestone'));
          for (let yy = 0; yy <= h; yy++) {
            const y = by + yy;
            g.set(x, y, z, g.role(yy === 0 ? 'foundation' : yy === h ? 'trim' : 'wall', x, y, z, 'minecraft:stone_bricks'));
          }
          const corner = Math.abs(dx) === r && Math.abs(dz) === r;
          if (s.crenellations && (corner || (Math.abs(dx) === r) !== (Math.abs(dz) === r) && (dx + dz) % 2 === 0)) {
            g.set(x, by + h + 1, z, g.role('wall', x, by + h + 1, z, 'minecraft:stone_bricks'));
          } else if (!s.crenellations && dx === 0 && dz === 0) {
            g.set(x, by + h + 1, z, g.role('light', x, by + h + 1, z, 'minecraft:lantern'));
          }
        }
      }
    }
  }
}

export function genPath(s: PathShape, g: GenContext): void {
  if (s.points.length === 0) return;
  const w = clamp(s.width, 1, 16);
  const inner = w / 2 + 0.21;
  const fringe = s.ragged ? 1.1 : 0;
  const by = s.baseY;
  for (const { x, z, d } of polylineCells(s.points, w, fringe).values()) {
    if (d > inner - (s.ragged && w > 1 ? 0.5 : 0)) {
      // Organic edges: noisy falloff instead of a hard border.
      if (!s.ragged) {
        if (d > inner) continue;
      } else {
        const t = (d - (inner - 0.5)) / (fringe + 0.5);
        const n = 0.6 * valueNoise2(x, z, 2.5, s.seed) + 0.4 * rand3(x, 7, z, s.seed);
        if (n < t) continue;
      }
    }
    g.soft(x, by - 1, z, g.role('path', x, by - 1, z, 'minecraft:gravel'));
  }
}

const SPECIES: Record<string, [string, string]> = {
  oak: ['minecraft:oak_log', 'minecraft:oak_leaves'],
  spruce: ['minecraft:spruce_log', 'minecraft:spruce_leaves'],
  birch: ['minecraft:birch_log', 'minecraft:birch_leaves'],
  cherry: ['minecraft:cherry_log', 'minecraft:cherry_leaves'],
};

export function genTree(s: TreeShape, g: GenContext): void {
  const h = clamp(s.height, 3, 32);
  const { x, z, seed } = s;
  const species = SPECIES[s.species] ?? SPECIES.oak;
  const by = s.baseY;
  const logOf = (y: number) =>
    s.species === 'palette' ? g.oriented('log', x, y, z, 'minecraft:oak_log', 'y') : withProps(species[0], { axis: 'y' });
  const leafOf = (lx: number, ly: number, lz: number) =>
    leafState(s.species === 'palette' ? g.role('leaves', lx, ly, lz, 'minecraft:oak_leaves') : species[1]);

  for (let y = by; y < by + h; y++) g.set(x, y, z, logOf(y));

  const blob = (cy: number, rx: number, ry: number, below: number, above: number) => {
    const R = Math.ceil(rx);
    for (let dy = -below; dy <= above; dy++) {
      for (let dx = -R; dx <= R; dx++) {
        for (let dz = -R; dz <= R; dz++) {
          const v = (dx * dx + dz * dz) / (rx * rx) + (dy * dy) / (ry * ry);
          if (v > 1 - 0.35 * rand3(x + dx, cy + dy, z + dz, seed)) continue;
          if (dx === 0 && dz === 0 && cy + dy < by + h) continue;
          g.soft(x + dx, cy + dy, z + dz, leafOf(x + dx, cy + dy, z + dz));
        }
      }
    }
  };

  const top = by + h - 1;
  if (s.species === 'spruce') {
    for (let y = by + 2; y <= top + 1; y++) {
      const t = (top + 1 - y) / Math.max(1, h - 1);
      let r = Math.round(t * Math.min(3.2, 1 + h / 4));
      if ((top - y) % 2 === 1) r = Math.max(0, r - 1);
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (dx * dx + dz * dz > r * r + 0.5) continue;
          if (dx === 0 && dz === 0 && y <= top) continue;
          g.soft(x + dx, y, z + dz, leafOf(x + dx, y, z + dz));
        }
      }
    }
    g.soft(x, top + 2, z, leafOf(x, top + 2, z));
  } else if (s.species === 'cherry') {
    blob(top, Math.min(5, 2.5 + h / 4), 1.8, 1, 1);
  } else if (s.species === 'birch') {
    blob(top, 2.2, 2.6, 2, 1);
  } else {
    blob(top, Math.min(4, 2 + h / 5), 2.4, 2, 1);
  }
}
