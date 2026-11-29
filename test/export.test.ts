import { gunzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { VoxelWorld } from '../src/core/voxels';
import { bitsFor, exportLitematic, exportSponge, packBitArray, unpackBitArray } from '../src/export/litematic';
import { compound, int, list, long, readNbt, str, T, toPlain, writeNbt, longArray } from '../src/export/nbt';

describe('nbt', () => {
  it('round-trips', () => {
    const v = compound({
      a: int(-5),
      b: str('héllo'),
      c: long(-1n),
      d: list(T.Compound, [compound({ x: int(1) })]),
      e: longArray(new BigInt64Array([1n, -2n, 9007199254740993n])),
      f: list(T.Compound, []),
    });
    const r = readNbt(writeNbt(v));
    expect(r.name).toBe('');
    expect(toPlain(r.value)).toEqual({ a: -5, b: 'héllo', c: -1n, d: [{ x: 1 }], e: new BigInt64Array([1n, -2n, 9007199254740993n]), f: [] });
  });
});

describe('bit array', () => {
  it('matches litematica bit sizing', () => {
    expect(bitsFor(1)).toBe(2);
    expect(bitsFor(4)).toBe(2);
    expect(bitsFor(5)).toBe(3);
    expect(bitsFor(17)).toBe(5);
    expect(bitsFor(256)).toBe(8);
    expect(bitsFor(257)).toBe(9);
  });
  it('round-trips values spanning long boundaries', () => {
    for (const bits of [2, 3, 5, 7, 12, 13]) {
      const vals = Array.from({ length: 300 }, (_, i) => (i * 2654435761) % (1 << bits));
      const packed = packBitArray(vals, bits);
      expect(packed.length).toBe(Math.ceil((300 * bits) / 64));
      expect(unpackBitArray(packed, bits, vals.length)).toEqual(vals);
    }
  });
});

describe('litematic', () => {
  it('writes a valid structure', () => {
    const w = new VoxelWorld();
    w.set(10, 64, 10, 'minecraft:stone');
    w.set(12, 65, 11, 'minecraft:oak_stairs[facing=north,half=bottom]');
    w.set(11, 64, 10, 'minecraft:stone');
    const bytes = exportLitematic(w, { name: 'Test', dataVersion: 4790 });
    const root = toPlain(readNbt(gunzipSync(bytes)).value) as Record<string, any>;
    expect(root.Version).toBe(6);
    expect(root.MinecraftDataVersion).toBe(4790);
    expect(root.Metadata.EnclosingSize).toEqual({ x: 3, y: 2, z: 2 });
    expect(root.Metadata.TotalBlocks).toBe(3);
    const region = root.Regions.Test;
    expect(region.Size).toEqual({ x: 3, y: 2, z: 2 });
    const pal = region.BlockStatePalette as { Name: string; Properties?: Record<string, string> }[];
    expect(pal[0].Name).toBe('minecraft:air');
    const names = pal.map((p) => p.Name);
    const idx = unpackBitArray(region.BlockStates, bitsFor(pal.length), 12);
    const at = (x: number, y: number, z: number) => pal[idx[(y * 2 + z) * 3 + x]];
    expect(at(0, 0, 0).Name).toBe('minecraft:stone');
    expect(at(1, 0, 0).Name).toBe('minecraft:stone');
    expect(at(2, 1, 1)).toEqual({ Name: 'minecraft:oak_stairs', Properties: { facing: 'north', half: 'bottom' } });
    expect(at(2, 0, 0).Name).toBe('minecraft:air');
    expect(names.length).toBe(3);
  });

  it('writes sponge schematics', () => {
    const w = new VoxelWorld();
    for (let i = 0; i < 200; i++) w.set(i, 0, 0, i % 2 ? 'minecraft:stone' : 'minecraft:dirt');
    const root = toPlain(readNbt(gunzipSync(exportSponge(w, { name: 'S', dataVersion: 1 }))).value) as Record<string, any>;
    expect(root.Width).toBe(200);
    expect(root.Palette['minecraft:dirt']).toBeDefined();
    expect(root.BlockData.length).toBe(200);
  });
});


describe('nbt strings', () => {
  it('uses Java modified UTF-8 (NUL as 2 bytes, astral chars as surrogate pairs)', async () => {
    const { encodeModifiedUtf8, decodeModifiedUtf8 } = await import('../src/export/nbt');
    expect([...encodeModifiedUtf8('\0')]).toEqual([0xc0, 0x80]);
    // U+1F3F0 (castle) → two 3-byte surrogates, never a 4-byte UTF-8 sequence.
    const castle = encodeModifiedUtf8('\u{1F3F0}');
    expect(castle.length).toBe(6);
    expect(castle.every((b) => (b & 0xf8) !== 0xf0)).toBe(true);
    const s = 'Castle 🏰 é\0x';
    expect(decodeModifiedUtf8(encodeModifiedUtf8(s))).toBe(s);
    const r = readNbt(writeNbt(compound({ n: str(s) })));
    expect(toPlain(r.value)).toEqual({ n: s });
  });
});
