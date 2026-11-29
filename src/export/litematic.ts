import { gzipSync } from 'fflate';
import { parseState } from '../core/blockstate';
import { registry, VoxelWorld } from '../core/voxels';
import { byteArray, compound, int, intArray, list, long, longArray, type NbtValue, short, str, T, writeNbt } from './nbt';

export interface ExportOptions {
  name: string;
  author?: string;
  description?: string;
  /** Minecraft data version (world_version in the client jar's version.json). */
  dataVersion: number;
}

export const DEFAULT_DATA_VERSION = 4189; // 1.21.4 — overridden by the loaded jar's version

/** Bits per palette entry, matching Litematica's LitematicaBlockStateContainer. */
export function bitsFor(paletteSize: number): number {
  return Math.max(2, 32 - Math.clz32(Math.max(1, paletteSize - 1)));
}

/** Tightly packed bit array (entries may span two longs), as LitematicaBitArray stores it. */
export function packBitArray(values: ArrayLike<number>, bits: number): BigInt64Array {
  const n = values.length;
  const longCount = Math.ceil((n * bits) / 64);
  const words = new Uint32Array(longCount * 2 + 1);
  for (let i = 0; i < n; i++) {
    const v = values[i] >>> 0;
    const bitPos = i * bits;
    const w = Math.floor(bitPos / 32);
    const off = bitPos % 32;
    words[w] = (words[w] | (v << off)) >>> 0;
    if (off + bits > 32) words[w + 1] = (words[w + 1] | (v >>> (32 - off))) >>> 0;
  }
  const out = new BigInt64Array(longCount);
  for (let k = 0; k < longCount; k++) {
    out[k] = BigInt.asIntN(64, (BigInt(words[2 * k + 1]) << 32n) | BigInt(words[2 * k]));
  }
  return out;
}

/** Inverse of packBitArray (Litematica's getAt), used for tests. */
export function unpackBitArray(longs: BigInt64Array, bits: number, n: number): number[] {
  const mask = (1n << BigInt(bits)) - 1n;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const start = i * bits;
    const a = Math.floor(start / 64);
    const b = Math.floor(((i + 1) * bits - 1) / 64);
    const off = BigInt(start % 64);
    const la = BigInt.asUintN(64, longs[a]);
    if (a === b) out.push(Number((la >> off) & mask));
    else {
      const lb = BigInt.asUintN(64, longs[b]);
      out.push(Number(((la >> off) | (lb << (64n - off))) & mask));
    }
  }
  return out;
}

function stateTag(state: string): NbtValue {
  const st = parseState(state);
  const tag: Record<string, NbtValue> = { Name: str(st.name) };
  const keys = Object.keys(st.props);
  if (keys.length) tag.Properties = compound(Object.fromEntries(keys.sort().map((k) => [k, str(st.props[k])])));
  return compound(tag);
}

interface Dense {
  size: [number, number, number];
  palette: string[];
  /** palette indices in Y-Z-X order: index = (y * sizeZ + z) * sizeX + x */
  indices: Uint32Array;
  nonAir: number;
}

export function densify(world: VoxelWorld): Dense {
  const b = world.bounds();
  if (!b) return { size: [1, 1, 1], palette: ['minecraft:air'], indices: new Uint32Array(1), nonAir: 0 };
  const sx = b.max[0] - b.min[0] + 1;
  const sy = b.max[1] - b.min[1] + 1;
  const sz = b.max[2] - b.min[2] + 1;
  const palette = ['minecraft:air'];
  const idToPal = new Map<number, number>();
  const indices = new Uint32Array(sx * sy * sz);
  let nonAir = 0;
  world.forEach((x, y, z, _state, id) => {
    let p = idToPal.get(id);
    if (p === undefined) {
      p = palette.length;
      palette.push(registry.state(id));
      idToPal.set(id, p);
    }
    indices[((y - b.min[1]) * sz + (z - b.min[2])) * sx + (x - b.min[0])] = p;
    nonAir++;
  });
  return { size: [sx, sy, sz], palette, indices, nonAir };
}

export function buildLitematicNbt(world: VoxelWorld, opts: ExportOptions): NbtValue {
  const d = densify(world);
  const [sx, sy, sz] = d.size;
  const bits = bitsFor(d.palette.length);
  const now = BigInt(Date.now());
  const xyz = (x: number, y: number, z: number) => compound({ x: int(x), y: int(y), z: int(z) });
  const regionName = opts.name || 'Build';
  return compound({
    MinecraftDataVersion: int(opts.dataVersion),
    Version: int(6),
    SubVersion: int(1),
    Metadata: compound({
      Name: str(opts.name || 'Build'),
      Author: str(opts.author || 'MC Glade'),
      Description: str(opts.description || 'Made with MC Glade'),
      RegionCount: int(1),
      TotalBlocks: int(d.nonAir),
      TotalVolume: int(sx * sy * sz),
      TimeCreated: long(now),
      TimeModified: long(now),
      EnclosingSize: xyz(sx, sy, sz),
    }),
    Regions: compound({
      [regionName]: compound({
        Position: xyz(0, 0, 0),
        Size: xyz(sx, sy, sz),
        BlockStatePalette: list(T.Compound, d.palette.map(stateTag)),
        BlockStates: longArray(packBitArray(d.indices, bits)),
        TileEntities: list(T.Compound, []),
        Entities: list(T.Compound, []),
        PendingBlockTicks: list(T.Compound, []),
        PendingFluidTicks: list(T.Compound, []),
      }),
    }),
  });
}

export function exportLitematic(world: VoxelWorld, opts: ExportOptions): Uint8Array {
  return gzipSync(writeNbt(buildLitematicNbt(world, opts)));
}

// ---- Sponge schematic v2 (.schem) for WorldEdit / FAWE ------------------------------------

function varints(values: Uint32Array): Int8Array {
  const out: number[] = [];
  for (let v of values) {
    while ((v & ~0x7f) !== 0) {
      out.push((v & 0x7f) | 0x80);
      v >>>= 7;
    }
    out.push(v);
  }
  return new Int8Array(Uint8Array.from(out).buffer);
}

export function buildSpongeNbt(world: VoxelWorld, opts: ExportOptions): NbtValue {
  const d = densify(world);
  const [sx, sy, sz] = d.size;
  // Sponge index order is (y * Length + z) * Width + x — identical to our dense layout.
  return compound({
    Version: int(2),
    DataVersion: int(opts.dataVersion),
    Width: short(sx),
    Height: short(sy),
    Length: short(sz),
    Offset: intArray(new Int32Array([0, 0, 0])),
    PaletteMax: int(d.palette.length),
    Palette: compound(Object.fromEntries(d.palette.map((s, i) => [s, int(i)]))),
    BlockData: byteArray(varints(d.indices)),
    BlockEntities: list(T.Compound, []),
    Metadata: compound({ Name: str(opts.name || 'Build'), Author: str(opts.author || 'MC Glade') }),
  });
}

export function exportSponge(world: VoxelWorld, opts: ExportOptions): Uint8Array {
  return gzipSync(writeNbt(buildSpongeNbt(world, opts), 'Schematic'));
}
