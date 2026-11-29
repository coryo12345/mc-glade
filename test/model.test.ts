import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockName } from '../src/core/blockstate';
import { PRESET_PALETTES } from '../src/core/palette';
import { type Atlas, BlockBakery, emptyRaw, extractZip } from '../src/mc/assets';
import { bakeElements, type BlockstateJson, defaultProps, faceCorners, type Quad, resolveModel, rotateModel, selectModels, type TextureInfo } from '../src/mc/model';

const TEX: TextureInfo = { u0: 0, v0: 0, u1: 1, v1: 1, layer: 'opaque' };

function fakeAtlas(layerOf: (n: string) => TextureInfo['layer'] = () => 'opaque'): Atlas {
  const rects = new Map<string, TextureInfo>();
  return {
    width: 1,
    height: 1,
    data: new Uint8Array(4),
    rects: new Proxy(rects, {
      get(target, prop) {
        if (prop === 'get') return (n: string) => ({ ...TEX, layer: layerOf(n) });
        return Reflect.get(target, prop);
      },
    }),
    missing: TEX,
    images: new Map(),
  };
}

describe('geometry', () => {
  it('face corners wind counter-clockwise when seen from outside', () => {
    const f: [number, number, number] = [0, 0, 0];
    const t: [number, number, number] = [16, 16, 16];
    const quads: Quad[] = [];
    bakeElements(
      { elements: [{ from: f, to: t, faces: { north: { texture: '#a' }, south: { texture: '#a' }, east: { texture: '#a' }, west: { texture: '#a' }, up: { texture: '#a' }, down: { texture: '#a' } } }], textures: { a: 'x' } },
      () => TEX,
      TEX,
      quads,
    );
    const expected: Record<string, number[]> = { north: [0, 0, -1], south: [0, 0, 1], east: [1, 0, 0], west: [-1, 0, 0], up: [0, 1, 0], down: [0, -1, 0] };
    const dirs = ['north', 'south', 'east', 'west', 'up', 'down'];
    quads.forEach((q, i) => {
      expect(q.normal.map((n) => Math.round(n) + 0)).toEqual(expected[dirs[i]]);
      // triangle (0,3,2) normal must match the outward normal
      const p = (k: number) => [q.pos[k * 3], q.pos[k * 3 + 1], q.pos[k * 3 + 2]];
      const [a, b, c] = [p(0), p(3), p(2)];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const dot = n[0] * q.normal[0] + n[1] * q.normal[1] + n[2] * q.normal[2];
      expect(dot).toBeGreaterThan(0);
    });
    expect(faceCorners('up', f, t)[0]).toEqual([0, 16, 0]);
  });

  it('model rotation follows Minecraft conventions', () => {
    // y=90: east-facing → south-facing
    expect(rotateModel([16, 8, 8], 0, 90)).toEqual([8, 8, 16]);
    // x=90: up → north
    expect(rotateModel([8, 16, 8], 90, 0)).toEqual([8, 8, 0]);
  });

  it('applies face uv rotation', () => {
    const quads: Quad[] = [];
    bakeElements({ elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { up: { texture: '#a', uv: [0, 0, 16, 16], rotation: 90 } } }], textures: { a: 'x' } }, () => TEX, TEX, quads);
    // TL vertex gets the BL uv corner after a 90° rotation
    expect(quads[0].uv.slice(0, 2)).toEqual([0, 1]);
  });
});

describe('blockstates', () => {
  const stairs: BlockstateJson = {
    variants: {
      'facing=east,half=bottom,shape=straight': { model: 'block/s' },
      'facing=north,half=bottom,shape=straight': { model: 'block/s', y: 270 },
      'facing=north,half=top,shape=straight': { model: 'block/s', x: 180, y: 270 },
    },
  };
  it('selects variants with defaults for missing props', () => {
    expect(selectModels(stairs, 'minecraft:x[facing=north]')[0].y).toBe(270);
    expect(selectModels(stairs, 'minecraft:x[facing=north,half=top]')[0].x).toBe(180);
    expect(defaultProps({ variants: { 'axis=x': { model: 'a' }, 'axis=y': { model: 'b' } } }).axis).toBe('y');
  });
  it('evaluates multipart conditions', () => {
    const fence: BlockstateJson = {
      multipart: [
        { apply: { model: 'post' } },
        { when: { north: 'true' }, apply: { model: 'side' } },
        { when: { OR: [{ east: 'true' }, { west: 'true' }] }, apply: { model: 'ew' } },
        { when: { south: 'true|false' }, apply: { model: 'any' } },
      ],
    };
    expect(selectModels(fence, 'f[north=true,east=false,west=false,south=false]').map((m) => m.model)).toEqual(['post', 'side', 'any']);
    expect(selectModels(fence, 'f[west=true]').map((m) => m.model)).toEqual(['post', 'ew', 'any']);
  });
  it('resolves parents and texture variables', () => {
    const models = new Map([
      ['minecraft:block/cube_all', { parent: 'block/cube', textures: { particle: '#all', down: '#all' } }],
      ['minecraft:block/cube', { elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { down: { texture: '#down' } } }] }],
      ['minecraft:block/stone', { parent: 'minecraft:block/cube_all', textures: { all: 'block/stone' } }],
    ] as [string, never][]);
    const m = resolveModel('block/stone', models)!;
    expect(m.elements).toHaveLength(1);
    expect(m.textures.all).toBe('block/stone');
  });
});

// ---- Integration with a real Minecraft jar (skipped when none is installed) ------------------

function findJar(): string | null {
  if (process.env.MC_JAR && fs.existsSync(process.env.MC_JAR)) return process.env.MC_JAR;
  const root = process.platform === 'win32' ? path.join(process.env.APPDATA ?? '', '.minecraft') : path.join(os.homedir(), '.minecraft');
  const vdir = path.join(root, 'versions');
  if (!fs.existsSync(vdir)) return null;
  const jars = fs
    .readdirSync(vdir)
    .map((v) => path.join(vdir, v, `${v}.jar`))
    .filter((j) => fs.existsSync(j) && fs.statSync(j).size > 1e7)
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return jars[0] ?? null;
}

const jar = findJar();

describe.skipIf(!jar)('real Minecraft assets', () => {
  const raw = emptyRaw();
  if (jar) extractZip(new Uint8Array(fs.readFileSync(jar)), raw, path.basename(jar));
  const cutout = (n: string) => (/glass|leaves/.test(n) ? 'cutout' : 'opaque') as TextureInfo['layer'];
  const bakery = new BlockBakery(raw, fakeAtlas(cutout));

  it('reads the version', () => {
    expect(raw.version?.dataVersion).toBeGreaterThan(3000);
    expect(raw.blockstates.size).toBeGreaterThan(800);
  });

  it('bakes every block state without errors', () => {
    let empty = 0;
    for (const name of bakery.blockNames()) {
      const b = bakery.bake(bakery.defaultState(name));
      if (b.quads.length === 0) empty++;
    }
    // Only things like light, barrier, structure_void… have no geometry.
    expect(empty).toBeLessThan(40);
  });

  it('classifies occlusion and shapes', () => {
    expect(bakery.bake('minecraft:stone').occludes).toBe(true);
    expect(bakery.bake('minecraft:glass').occludes).toBe(false);
    expect(bakery.bake('minecraft:glass').fullCube).toBe(true);
    expect(bakery.bake('minecraft:oak_stairs[facing=north,half=bottom,shape=straight]').occludes).toBe(false);
    const post = bakery.bake('minecraft:oak_fence').quads.length;
    expect(bakery.bake('minecraft:oak_fence[north=true,east=true]').quads.length).toBeGreaterThan(post);
    expect(bakery.defaultState('minecraft:oak_log')).toContain('axis=y');
  });

  it('every block the generators can place exists in this version', async () => {
    const { SceneBuilder, emptyScene } = await import('../src/gen/scene');
    const { defaultsFor } = await import('../src/gen/shapes');
    const pal = new Map(PRESET_PALETTES.map((p) => [p.id, p]));
    const shapes = [];
    for (const p of PRESET_PALETTES) {
      for (let seed = 0; seed < 6; seed++) {
        const mk = (kind: Parameters<typeof defaultsFor>[0], over: object) => ({ ...defaultsFor(kind, p.id), seed, ...over });
        const off = seed * 40;
        shapes.push(
          mk('house', { x0: off, z0: 0, x1: off + 10, z1: 8, floors: 2, chimney: true, details: 'lush', weathering: 3 }),
          mk('tower', { cx: off, cz: 30, weathering: 3, roof: seed % 2 ? 'cone' : 'crenellated' }),
          mk('wall', { points: [[off, 50], [off + 20, 50]], weathering: 3 }),
          mk('path', { points: [[off, 60], [off + 30, 60]], lamps: true, flowers: true }),
          mk('tree', { x: off, z: 70, height: 8, species: 'palette' }),
          ...(['meadow', 'flowers', 'farm', 'pond'] as const).map((style, i) => mk('garden', { cx: off + i * 12, cz: 90, radius: 5, style })),
        );
      }
    }
    const { world } = new SceneBuilder().build({ ...emptyScene(), shapes: shapes as never }, pal);
    const missing = [...new Set([...world.counts().keys()].map(blockName))].filter((n) => !raw.blockstates.has(n));
    expect(missing).toEqual([]);
  });

  it('every preset palette block exists in this version', () => {
    const missing: string[] = [];
    for (const p of PRESET_PALETTES) for (const list of Object.values(p.roles)) for (const b of list) if (!raw.blockstates.has(blockName(b.block))) missing.push(`${p.name}: ${b.block}`);
    expect(missing).toEqual([]);
  });
});
