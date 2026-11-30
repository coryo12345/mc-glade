import { unzipSync } from 'fflate';
import { blockName, isStairs, withProps } from '../core/blockstate';
import { PRESET_PALETTES } from '../core/palette';
import { registry } from '../core/voxels';
import { FALLBACK_BLOCKS, fallbackColor, fallbackElements } from './fallback';
import {
  bakeElements,
  type BakedBlock,
  type BlockstateJson,
  blockProperties,
  defaultProps,
  type ModelElement,
  type ModelJson,
  type Quad,
  resolveModel,
  selectModels,
  type TextureInfo,
  tintFor,
} from './model';

// ---- Raw asset extraction ----------------------------------------------------------------

export interface RawAssets {
  blockstates: Map<string, BlockstateJson>;
  models: Map<string, ModelJson>;
  /** "minecraft:block/stone" → PNG bytes */
  textures: Map<string, Uint8Array>;
  version: { id: string; dataVersion: number } | null;
  sources: string[];
}

export function emptyRaw(): RawAssets {
  return { blockstates: new Map(), models: new Map(), textures: new Map(), version: null, sources: [] };
}

const ASSET_RE = /(?:^|\/)assets\/([^/]+)\/(blockstates|models|textures)\/(.+)$/;

/** Extract the relevant files of a client jar or resource pack zip into `into` (later wins). */
export function extractZip(bytes: Uint8Array, into: RawAssets, label: string): void {
  const td = new TextDecoder();
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (f.name === 'version.json') return true;
      const m = ASSET_RE.exec(f.name);
      if (!m) return false;
      if (m[2] === 'blockstates') return m[3].endsWith('.json');
      if (m[2] === 'models') return m[3].endsWith('.json') && !m[3].startsWith('item/');
      return m[3].startsWith('block/') && m[3].endsWith('.png');
    },
  });
  for (const [path, data] of Object.entries(files)) {
    if (path === 'version.json') {
      try {
        const v = JSON.parse(td.decode(data));
        into.version = { id: String(v.id ?? v.name), dataVersion: Number(v.world_version) || 0 };
      } catch {
        /* ignore */
      }
      continue;
    }
    const m = ASSET_RE.exec(path);
    if (!m) continue;
    const [, ns, kind, rest] = m;
    const id = `${ns}:${rest.replace(/\.(json|png)$/, '')}`;
    if (kind === 'textures') {
      into.textures.set(id, data);
      continue;
    }
    try {
      const json = JSON.parse(td.decode(data));
      if (kind === 'blockstates') into.blockstates.set(id, json);
      else into.models.set(id, json);
    } catch {
      /* malformed json in a pack — skip */
    }
  }
  into.sources.push(label);
}

// ---- Textures & atlas --------------------------------------------------------------------

export interface DecodedTexture {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export async function decodePng(bytes: Uint8Array): Promise<DecodedTexture> {
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/png' }));
  const size = Math.min(bmp.width, bmp.height); // animated strips: first frame only
  const canvas = new OffscreenCanvas(bmp.width, size);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  const img = ctx.getImageData(0, 0, bmp.width, size);
  bmp.close();
  return { width: img.width, height: img.height, data: img.data };
}

export function classifyAlpha(t: DecodedTexture): TextureInfo['layer'] {
  let transparent = false;
  for (let i = 3; i < t.data.length; i += 4) {
    const a = t.data[i];
    if (a === 255) continue;
    if (a > 8 && a < 240) return 'translucent';
    transparent = true;
  }
  return transparent ? 'cutout' : 'opaque';
}

export interface Atlas {
  width: number;
  height: number;
  data: Uint8Array;
  rects: Map<string, TextureInfo>;
  missing: TextureInfo;
  /** Small per-texture images for UI icons. */
  images: Map<string, DecodedTexture>;
}

export function buildAtlas(textures: Map<string, DecodedTexture>): Atlas {
  const entries = [...textures.entries()];
  const missing: DecodedTexture = { width: 16, height: 16, data: new Uint8ClampedArray(16 * 16 * 4) };
  for (let i = 0; i < 256; i++) {
    const on = ((i % 16 >> 3) ^ (i >> 7)) & 1;
    missing.data.set(on ? [200, 0, 200, 255] : [20, 20, 20, 255], i * 4);
  }
  entries.push(['__missing', missing]);
  let tile = 16;
  for (const [, t] of entries) tile = Math.max(tile, Math.min(32, t.width));
  const pad = tile / 2;
  const slot = tile + pad * 2;
  const cols = Math.ceil(Math.sqrt(entries.length));
  const width = cols * slot;
  const rows = Math.ceil(entries.length / cols);
  const height = rows * slot;
  const data = new Uint8Array(width * height * 4);
  const rects = new Map<string, TextureInfo>();
  entries.forEach(([name, t], i) => {
    const sx = (i % cols) * slot;
    const sy = Math.floor(i / cols) * slot;
    // Copy with wrap-around padding so mipmaps don't bleed foreign colours.
    for (let py = 0; py < slot; py++) {
      const ty = (((py - pad) % tile) + tile) % tile;
      const srcY = Math.floor((ty * t.height) / tile);
      for (let px = 0; px < slot; px++) {
        const tx = (((px - pad) % tile) + tile) % tile;
        const srcX = Math.floor((tx * t.width) / tile);
        const s = (srcY * t.width + srcX) * 4;
        const d = ((sy + py) * width + sx + px) * 4;
        data[d] = t.data[s];
        data[d + 1] = t.data[s + 1];
        data[d + 2] = t.data[s + 2];
        data[d + 3] = t.data[s + 3];
      }
    }
    rects.set(name, {
      u0: (sx + pad) / width,
      v0: (sy + pad) / height,
      u1: (sx + pad + tile) / width,
      v1: (sy + pad + tile) / height,
      layer: classifyAlpha(t),
    });
  });
  const miss = rects.get('__missing')!;
  return { width, height, data, rects, missing: miss, images: textures };
}

/** Procedural textures for the fallback (no Minecraft assets) mode. */
export function fallbackTextures(names: string[]): Map<string, DecodedTexture> {
  const out = new Map<string, DecodedTexture>();
  for (const name of names) {
    const c = fallbackColor(name);
    const n = name.replace(/^.*:/, '');
    const glass = /glass|pane/.test(n);
    const leaves = /leaves/.test(n);
    const data = new Uint8ClampedArray(16 * 16 * 4);
    let seed = 0;
    for (let i = 0; i < n.length; i++) seed = (seed * 31 + n.charCodeAt(i)) >>> 0;
    for (let i = 0; i < 256; i++) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      const noise = ((seed >>> 16) & 31) - 16;
      const x = i % 16;
      const y = i >> 4;
      const edge = x === 0 || y === 0 || x === 15 || y === 15;
      let a = 255;
      if (glass) a = edge ? 255 : 0;
      if (leaves && (seed >>> 8) % 5 === 0) a = 0;
      const k = edge && !glass ? -18 : 0;
      data.set([((c >> 16) & 255) + noise + k, ((c >> 8) & 255) + noise + k, (c & 255) + noise + k, a], i * 4);
    }
    out.set(`fallback:${blockName(name)}`, { width: 16, height: 16, data });
  }
  return out;
}

export function fallbackBlockNames(): string[] {
  const set = new Set(FALLBACK_BLOCKS);
  for (const p of PRESET_PALETTES) for (const list of Object.values(p.roles)) for (const b of list) set.add(blockName(b.block));
  return [...set].sort();
}

// ---- Bakery ------------------------------------------------------------------------------

const LIQUID: Record<string, string> = {
  'minecraft:water': 'minecraft:block/water_still',
  'minecraft:lava': 'minecraft:block/lava_still',
};

function cubeElement(from: [number, number, number], to: [number, number, number], tex: string, tint = false): ModelElement {
  const faces: ModelElement['faces'] = {};
  for (const d of ['north', 'south', 'east', 'west', 'up', 'down'] as const) {
    faces[d] = { texture: tex, cullface: d, ...(tint ? { tintindex: 0 } : {}) };
  }
  return { from, to, faces };
}

export class BlockBakery {
  private cache = new Map<number, BakedBlock>();
  private propsCache = new Map<string, Record<string, string[]>>();

  constructor(
    readonly raw: RawAssets | null,
    readonly atlas: Atlas,
  ) {}

  get hasAssets(): boolean {
    return !!this.raw;
  }

  get dataVersion(): number | null {
    return this.raw?.version?.dataVersion || null;
  }

  private lookup = (name: string) => this.atlas.rects.get(name);

  bakeId(id: number): BakedBlock {
    let b = this.cache.get(id);
    if (!b) {
      b = this.bake(registry.state(id));
      this.cache.set(id, b);
    }
    return b;
  }

  bake(state: string): BakedBlock {
    const name = blockName(state);
    const quads: Quad[] = [];
    let occludes = false;
    let fullCube = false;
    const add = (elements: ModelElement[], textures: Record<string, string>, x = 0, y = 0, uvlock = false) => {
      const st = bakeElements({ elements, textures, x, y, uvlock }, this.lookup, this.atlas.missing, quads);
      occludes ||= st.fullOpaqueCube;
      fullCube ||= st.fullCube;
    };

    const bs = this.raw?.blockstates.get(name);
    if (this.raw && LIQUID[name]) {
      add([cubeElement([0, 0, 0], [16, 14, 16], '#t', name === 'minecraft:water')], { t: LIQUID[name] });
      occludes = false;
      fullCube = true;
    } else if (this.raw && bs) {
      for (const am of selectModels(bs, state)) {
        const m = resolveModel(am.model, this.raw.models);
        if (!m) continue;
        let elements = m.elements;
        let textures = m.textures;
        if (!elements || elements.length === 0) {
          if (name.endsWith('_bed')) {
            // Beds: a wooden frame with a wool mattress in the bed's colour.
            const color = name.slice(name.indexOf(':') + 1, -'_bed'.length);
            elements = [cubeElement([0, 0, 0], [16, 3, 16], '#frame'), cubeElement([0, 3, 0], [16, 9, 16], '#wool')];
            textures = { ...m.textures, frame: 'minecraft:block/oak_planks', wool: `minecraft:block/${color}_wool` };
          } else {
            // Entity-rendered blocks (chests, signs…): approximate with a particle-textured box.
            if (!m.textures.particle) continue;
            elements = [cubeElement([1, 0, 1], [15, 14, 15], '#particle')];
          }
          elements[0].faces.down!.cullface = 'down';
          for (const el of elements) for (const f of Object.values(el.faces)) if (f && f !== el.faces.down) delete f.cullface;
        }
        add(elements, textures, am.x, am.y, am.uvlock);
      }
    } else {
      const fb = fallbackElements(state);
      add(fb.elements, { all: this.raw ? '__missing' : `fallback:${name}` }, 0, fb.y);
    }
    return { quads, occludes, fullCube, tintColor: tintFor(state) };
  }

  /** All placeable block names (namespaced). */
  blockNames(): string[] {
    if (!this.raw) return fallbackBlockNames();
    const skip = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air', 'minecraft:moving_piston', 'minecraft:piston_head']);
    return [...this.raw.blockstates.keys()].filter((n) => !skip.has(n)).sort();
  }

  has(name: string): boolean {
    return this.raw ? this.raw.blockstates.has(blockName(name)) : true;
  }

  properties(name: string): Record<string, string[]> {
    const n = blockName(name);
    let p = this.propsCache.get(n);
    if (!p) {
      const bs = this.raw?.blockstates.get(n);
      p = bs ? blockProperties(bs) : {};
      this.propsCache.set(n, p);
    }
    return p;
  }

  /** A sensible full default state for a block name. */
  defaultState(name: string): string {
    const n = blockName(name);
    const bs = this.raw?.blockstates.get(n);
    if (!bs) return isStairs(n) ? withProps(n, { facing: 'north', half: 'bottom' }) : n;
    const props = defaultProps(bs);
    // Connection props are recomputed by post-processing; leave them out.
    for (const k of ['north', 'south', 'east', 'west', 'up', 'shape']) delete props[k];
    return withProps(n, props);
  }

  /** Texture used to draw a block's icon: [top, side]. */
  iconTextures(state: string): [string | null, string | null] {
    const name = blockName(state);
    if (!this.raw) return [`fallback:${name}`, `fallback:${name}`];
    const bs = this.raw.blockstates.get(name);
    if (LIQUID[name]) return [LIQUID[name], LIQUID[name]];
    if (!bs) return [null, null];
    const am = selectModels(bs, this.defaultState(name))[0];
    const m = am && resolveModel(am.model, this.raw.models);
    if (!m) return [null, null];
    const res = (r?: string) => {
      let ref = r;
      for (let i = 0; ref?.startsWith('#') && i < 10; i++) ref = m.textures[ref.slice(1)];
      return ref && !ref.startsWith('#') ? (ref.includes(':') ? ref : `minecraft:${ref}`) : null;
    };
    const el = m.elements?.find((e) => e.faces?.up || e.faces?.north) ?? m.elements?.[0];
    const top = res(el?.faces?.up?.texture) ?? res(m.textures.particle);
    const side = res(el?.faces?.north?.texture ?? el?.faces?.south?.texture ?? el?.faces?.east?.texture) ?? top;
    return [top, side];
  }
}

