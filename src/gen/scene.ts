import { isAir } from '../core/blockstate';
import { type Palette, PRESET_PALETTES, RolePicker } from '../core/palette';
import { postProcess } from '../core/postprocess';
import { packKey, registry, VoxelWorld } from '../core/voxels';
import { type Fx, GenContext, type ShapeOutput } from './context';
import { genGarden } from './garden';
import { genHouse } from './house';
import { genPath, genTree, genWall } from './nature';
import type { Shape } from './shapes';
import { genTower } from './tower';

export interface SceneData {
  version: 1;
  name: string;
  shapes: Shape[];
  /** Manual block edits keyed "x,y,z" → block state (minecraft:air erases). */
  edits: Record<string, string>;
}

export function emptyScene(): SceneData {
  return { version: 1, name: 'Untitled', shapes: [], edits: {} };
}

export function generateShape(shape: Shape, palette: Palette): ShapeOutput {
  const g = new GenContext(new RolePicker(palette, shape.seed));
  switch (shape.kind) {
    case 'house':
      genHouse(shape, g);
      break;
    case 'tower':
      genTower(shape, g);
      break;
    case 'wall':
      genWall(shape, g);
      break;
    case 'path':
      genPath(shape, g);
      break;
    case 'tree':
      genTree(shape, g);
      break;
    case 'garden':
      genGarden(shape, g);
      break;
  }
  return g.out;
}

export interface BuildResult {
  world: VoxelWorld;
  /** packed key → id of the shape that produced the block (absent for manual edits). */
  owner: Map<number, string>;
  /** Positions where a shape generated a block that a manual edit then replaced. */
  shadowed: Set<number>;
  /** Visual effects (chimney smoke, fireflies…) from all shapes. */
  fx: Fx[];
}

/** Composes shapes + manual edits into a world, caching per-shape generation. */
export class SceneBuilder {
  private cache = new Map<string, { key: string; out: ShapeOutput }>();

  constructor(public isSolid?: (state: string) => boolean) {}

  build(scene: SceneData, palettes: Map<string, Palette>): BuildResult {
    const world = new VoxelWorld();
    const owner = new Map<number, string>();
    const fx: Fx[] = [];
    const live = new Set<string>();
    for (const shape of scene.shapes) {
      live.add(shape.id);
      const palette = palettes.get(shape.paletteId) ?? palettes.values().next().value ?? PRESET_PALETTES[0];
      const key = JSON.stringify(shape) + '|' + JSON.stringify(palette);
      let entry = this.cache.get(shape.id);
      if (!entry || entry.key !== key) {
        entry = { key, out: generateShape(shape, palette) };
        this.cache.set(shape.id, entry);
      }
      fx.push(...entry.out.fx);
      for (const [k, id] of entry.out.soft) {
        if (!world.blocks.has(k)) {
          world.blocks.set(k, id);
          owner.set(k, shape.id);
        }
      }
      for (const [k, id] of entry.out.hard) {
        if (id === 0) {
          world.blocks.delete(k);
          owner.delete(k);
        } else {
          world.blocks.set(k, id);
          owner.set(k, shape.id);
        }
      }
    }
    for (const id of this.cache.keys()) if (!live.has(id)) this.cache.delete(id);

    const shadowed = new Set<number>();
    for (const [pos, state] of Object.entries(scene.edits ?? {})) {
      const [x, y, z] = pos.split(',').map(Number);
      if (![x, y, z].every(Number.isInteger) || typeof state !== 'string') continue;
      const k = packKey(x, y, z);
      if (owner.delete(k)) shadowed.add(k);
      if (isAir(state)) world.blocks.delete(k);
      else world.blocks.set(k, registry.id(state));
    }
    postProcess(world, { isSolid: this.isSolid });
    return { world, owner, shadowed, fx };
  }
}
