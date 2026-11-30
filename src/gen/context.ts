import { blockName, canonical, isAir, withProps } from '../core/blockstate';
import { RolePicker, type RoleKey } from '../core/palette';
import { packKey, registry } from '../core/voxels';

/** Visual-only effects attached to a shape (not exported). */
export type Fx =
  /** `at`: packed key of the block the effect belongs to; the effect is hidden if it is gone. */
  | { kind: 'smoke'; x: number; y: number; z: number; at?: number }
  | { kind: 'fireflies'; x: number; y: number; z: number; r: number }
  /** Warm light seen through a window at night (position just inside the glass). */
  | { kind: 'window'; x: number; y: number; z: number; at?: number };

/** Blocks written by one shape. `soft` blocks only fill empty space when shapes are composed. */
export interface ShapeOutput {
  hard: Map<number, number>;
  soft: Map<number, number>;
  fx: Fx[];
  /**
   * Cells enclosed by the building's shell (rooms, floors, attic space under the roof). When
   * buildings overlap, another building's blocks inside this volume are dropped so the two
   * merge into one: walls open up and roofs intersect.
   */
  interior: Set<number>;
  /** Roof (and chimney) cells: never opened up when buildings are joined. */
  roof: Set<number>;
  /**
   * Decorations (window glass, shutters, flower boxes, pots, lanterns…): when parts or buildings
   * meet, these never replace another part's blocks, and another part's blocks always replace them.
   */
  deco: Set<number>;
  /** Decorations that only make sense together (a flower box and its pot): all or none survive. */
  decoGroups: number[][];
}

const AXIS_BLOCK = /(_log|_wood|_stem|_hyphae|basalt|_pillar|hay_block|bone_block|chain)$/;

export function hasAxis(state: string): boolean {
  const n = blockName(state);
  return AXIS_BLOCK.test(n);
}

export class GenContext {
  readonly out: ShapeOutput = { hard: new Map(), soft: new Map(), fx: [], interior: new Set(), roof: new Set(), deco: new Set(), decoGroups: [] };
  /** Vertical extent [bottom, top] that gradient palettes are stretched over. */
  span: [number, number] | null = null;
  /** When set, every key written with `set` is recorded (used to keep roof cells out of interiors). */
  trace: Set<number> | null = null;
  constructor(readonly picker: RolePicker) {}

  set(x: number, y: number, z: number, state: string): void {
    const k = packKey(x, y, z);
    this.out.soft.delete(k);
    this.out.deco.delete(k);
    this.trace?.add(k);
    if (isAir(state)) this.out.hard.set(k, 0);
    else this.out.hard.set(k, registry.id(state));
  }

  /** Write a decoration (see ShapeOutput.deco). */
  deco(x: number, y: number, z: number, state: string): void {
    this.set(x, y, z, state);
    this.out.deco.add(packKey(x, y, z));
  }

  /** Write decorations that stay or go together. */
  decoGroup(blocks: [number, number, number, string][]): void {
    for (const [x, y, z, st] of blocks) this.deco(x, y, z, st);
    this.out.decoGroups.push(blocks.map(([x, y, z]) => packKey(x, y, z)));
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

  /** Nothing written here at all (not even cleared interior air). */
  isFree(x: number, y: number, z: number): boolean {
    const k = packKey(x, y, z);
    return !this.out.hard.has(k) && !this.out.soft.has(k);
  }

  get seed(): number {
    return this.picker.seed;
  }

  has(x: number, y: number, z: number): boolean {
    const k = packKey(x, y, z);
    return (this.out.hard.get(k) ?? 0) !== 0 || this.out.soft.has(k);
  }

  /** Mark a cell as enclosed by this building. */
  inside(x: number, y: number, z: number): void {
    this.out.interior.add(packKey(x, y, z));
  }

  role(role: RoleKey, x: number, y: number, z: number, fallback: string): string {
    let t: number | undefined;
    if (this.span) {
      const [a, b] = this.span;
      t = Math.min(1, Math.max(0, (y - a) / Math.max(1, b - a)));
    }
    return canonical(this.picker.pick(role, x, y, z, fallback, t));
  }

  /** Pick a role block and orient it along an axis if it supports one (logs, pillars). */
  oriented(role: RoleKey, x: number, y: number, z: number, fallback: string, axis: 'x' | 'y' | 'z'): string {
    const b = this.role(role, x, y, z, fallback);
    return hasAxis(b) ? withProps(b, { axis }) : b;
  }
}
