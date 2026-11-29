import { canonical, isAir } from './blockstate';

// Sparse voxel storage. Block states are interned into a global registry so worlds can be
// compared cheaply by integer id.

const OFF_XZ = 4096;
const OFF_Y = 512;
const SPAN_XZ = 8192;
const SPAN_Y = 1024;

export function packKey(x: number, y: number, z: number): number {
  return ((x + OFF_XZ) * SPAN_XZ + (z + OFF_XZ)) * SPAN_Y + (y + OFF_Y);
}

export function unpackKey(k: number): [number, number, number] {
  const y = (k % SPAN_Y) - OFF_Y;
  const rest = Math.floor(k / SPAN_Y);
  const z = (rest % SPAN_XZ) - OFF_XZ;
  const x = Math.floor(rest / SPAN_XZ) - OFF_XZ;
  return [x, y, z];
}

export function inRange(x: number, y: number, z: number): boolean {
  return x >= -OFF_XZ && x < OFF_XZ && z >= -OFF_XZ && z < OFF_XZ && y >= -OFF_Y && y < OFF_Y;
}

class StateRegistry {
  private ids = new Map<string, number>();
  private states: string[] = ['minecraft:air'];
  constructor() {
    this.ids.set('minecraft:air', 0);
  }
  id(state: string): number {
    let id = this.ids.get(state);
    if (id !== undefined) return id;
    const c = canonical(state);
    id = this.ids.get(c);
    if (id === undefined) {
      id = this.states.length;
      this.states.push(c);
      this.ids.set(c, id);
    }
    this.ids.set(state, id);
    return id;
  }
  state(id: number): string {
    return this.states[id];
  }
}

export const registry = new StateRegistry();

export const CHUNK = 16;

export function chunkKeyOf(x: number, y: number, z: number): string {
  return `${Math.floor(x / CHUNK)},${Math.floor(y / CHUNK)},${Math.floor(z / CHUNK)}`;
}

export interface Bounds {
  min: [number, number, number];
  max: [number, number, number];
}

export class VoxelWorld {
  readonly blocks = new Map<number, number>();

  get size(): number {
    return this.blocks.size;
  }

  set(x: number, y: number, z: number, state: string | null | undefined): void {
    if (!inRange(x, y, z)) return;
    const k = packKey(x, y, z);
    if (!state || isAir(state)) this.blocks.delete(k);
    else this.blocks.set(k, registry.id(state));
  }

  setId(x: number, y: number, z: number, id: number): void {
    if (!inRange(x, y, z)) return;
    if (id === 0) this.blocks.delete(packKey(x, y, z));
    else this.blocks.set(packKey(x, y, z), id);
  }

  getId(x: number, y: number, z: number): number {
    return this.blocks.get(packKey(x, y, z)) ?? 0;
  }

  get(x: number, y: number, z: number): string | undefined {
    const id = this.blocks.get(packKey(x, y, z));
    return id === undefined ? undefined : registry.state(id);
  }

  has(x: number, y: number, z: number): boolean {
    return this.blocks.has(packKey(x, y, z));
  }

  delete(x: number, y: number, z: number): void {
    this.blocks.delete(packKey(x, y, z));
  }

  forEach(fn: (x: number, y: number, z: number, state: string, id: number) => void): void {
    for (const [k, id] of this.blocks) {
      const [x, y, z] = unpackKey(k);
      fn(x, y, z, registry.state(id), id);
    }
  }

  bounds(): Bounds | null {
    if (this.blocks.size === 0) return null;
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (const k of this.blocks.keys()) {
      const p = unpackKey(k);
      for (let i = 0; i < 3; i++) {
        if (p[i] < min[i]) min[i] = p[i];
        if (p[i] > max[i]) max[i] = p[i];
      }
    }
    return { min, max };
  }

  clone(): VoxelWorld {
    const w = new VoxelWorld();
    for (const [k, v] of this.blocks) w.blocks.set(k, v);
    return w;
  }

  /** Chunk keys whose content differs between this world and `other`. */
  diffChunks(other: VoxelWorld): Set<string> {
    const dirty = new Set<string>();
    const mark = (k: number) => {
      const [x, y, z] = unpackKey(k);
      dirty.add(chunkKeyOf(x, y, z));
    };
    for (const [k, v] of this.blocks) if (other.blocks.get(k) !== v) mark(k);
    for (const k of other.blocks.keys()) if (!this.blocks.has(k)) mark(k);
    return dirty;
  }

  /**
   * Chunks that need re-meshing after changing from `other` to this world: chunks of changed
   * blocks plus neighbouring chunks when a change touches a chunk border (face culling and AO
   * look one block across).
   */
  dirtyChunks(other: VoxelWorld): Set<string> {
    const dirty = new Set<string>();
    const mark = (k: number) => {
      const [x, y, z] = unpackKey(k);
      const lx = ((x % CHUNK) + CHUNK) % CHUNK;
      const ly = ((y % CHUNK) + CHUNK) % CHUNK;
      const lz = ((z % CHUNK) + CHUNK) % CHUNK;
      const dxs = lx === 0 ? [-1, 0] : lx === CHUNK - 1 ? [0, 1] : [0];
      const dys = ly === 0 ? [-1, 0] : ly === CHUNK - 1 ? [0, 1] : [0];
      const dzs = lz === 0 ? [-1, 0] : lz === CHUNK - 1 ? [0, 1] : [0];
      for (const dx of dxs) for (const dy of dys) for (const dz of dzs) dirty.add(chunkKeyOf(x + dx, y + dy, z + dz));
    };
    for (const [k, v] of this.blocks) if (other.blocks.get(k) !== v) mark(k);
    for (const k of other.blocks.keys()) if (!this.blocks.has(k)) mark(k);
    return dirty;
  }

  /** Count of each block state. */
  counts(): Map<string, number> {
    const m = new Map<string, number>();
    for (const id of this.blocks.values()) {
      const s = registry.state(id);
      m.set(s, (m.get(s) ?? 0) + 1);
    }
    return m;
  }
}
