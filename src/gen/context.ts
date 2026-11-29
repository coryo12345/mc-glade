import { blockName, canonical, isAir, withProps } from '../core/blockstate';
import { RolePicker, type RoleKey } from '../core/palette';
import { packKey, registry } from '../core/voxels';

/** Blocks written by one shape. `soft` blocks only fill empty space when shapes are composed. */
export interface ShapeOutput {
  hard: Map<number, number>;
  soft: Map<number, number>;
}

const AXIS_BLOCK = /(_log|_wood|_stem|_hyphae|basalt|_pillar|hay_block|bone_block|chain)$/;

export function hasAxis(state: string): boolean {
  const n = blockName(state);
  return AXIS_BLOCK.test(n);
}

export class GenContext {
  readonly out: ShapeOutput = { hard: new Map(), soft: new Map() };
  constructor(readonly picker: RolePicker) {}

  set(x: number, y: number, z: number, state: string): void {
    const k = packKey(x, y, z);
    this.out.soft.delete(k);
    if (isAir(state)) this.out.hard.set(k, 0);
    else this.out.hard.set(k, registry.id(state));
  }

  /** Write only where nothing else (from this or earlier shapes) exists. */
  soft(x: number, y: number, z: number, state: string): void {
    const k = packKey(x, y, z);
    if (this.out.hard.has(k)) return;
    this.out.soft.set(k, registry.id(state));
  }

  clear(x: number, y: number, z: number): void {
    this.set(x, y, z, 'minecraft:air');
  }

  has(x: number, y: number, z: number): boolean {
    const k = packKey(x, y, z);
    return (this.out.hard.get(k) ?? 0) !== 0 || this.out.soft.has(k);
  }

  role(role: RoleKey, x: number, y: number, z: number, fallback: string): string {
    return canonical(this.picker.pick(role, x, y, z, fallback));
  }

  /** Pick a role block and orient it along an axis if it supports one (logs, pillars). */
  oriented(role: RoleKey, x: number, y: number, z: number, fallback: string, axis: 'x' | 'y' | 'z'): string {
    const b = this.role(role, x, y, z, fallback);
    return hasAxis(b) ? withProps(b, { axis }) : b;
  }
}
