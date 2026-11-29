import { blockName } from '../core/blockstate';
import { CHUNK, registry, type VoxelWorld } from '../core/voxels';
import type { BlockBakery } from '../mc/assets';
import { DIR_VEC } from '../core/blockstate';
import { lightOf } from '../mc/light';

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  colors: Float32Array;
  /** Per-vertex emission (0 or 1): light-emitting blocks glow at night. */
  glows: Float32Array;
  indices: Uint32Array;
}

class Builder {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  glow: number[] = [];
  idx: number[] = [];
  get empty() {
    return this.idx.length === 0;
  }
  finish(): MeshData | null {
    if (this.empty) return null;
    return {
      positions: new Float32Array(this.pos),
      normals: new Float32Array(this.nrm),
      uvs: new Float32Array(this.uv),
      colors: new Float32Array(this.col),
      glows: new Float32Array(this.glow),
      indices: new Uint32Array(this.idx),
    };
  }
}

const AO_LEVELS = [0.52, 0.7, 0.86, 1];

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const tintCache = new Map<number, [number, number, number]>();
function tintRGB(hex: number): [number, number, number] {
  let t = tintCache.get(hex);
  if (!t) {
    t = [srgbToLinear(((hex >> 16) & 255) / 255), srgbToLinear(((hex >> 8) & 255) / 255), srgbToLinear((hex & 255) / 255)];
    tintCache.set(hex, t);
  }
  return t;
}

const glowCache = new Map<number, number>();
function glowOf(id: number): number {
  let g = glowCache.get(id);
  if (g === undefined) {
    g = lightOf(registry.state(id)) ? 1 : 0;
    glowCache.set(id, g);
  }
  return g;
}

const nameCache = new Map<number, string>();
function nameOf(id: number): string {
  let n = nameCache.get(id);
  if (n === undefined) {
    n = blockName(registry.state(id));
    nameCache.set(id, n);
  }
  return n;
}

/** Build geometry for one 16³ chunk. Positions are in world block coordinates. */
export function meshChunk(world: VoxelWorld, bakery: BlockBakery, cx: number, cy: number, cz: number): { solid: MeshData | null; translucent: MeshData | null } {
  const solid = new Builder();
  const trans = new Builder();
  const x0 = cx * CHUNK;
  const y0 = cy * CHUNK;
  const z0 = cz * CHUNK;
  const occ = (x: number, y: number, z: number) => {
    const id = world.getId(x, y, z);
    return id !== 0 && bakery.bakeId(id).occludes ? 1 : 0;
  };

  for (let x = x0; x < x0 + CHUNK; x++) {
    for (let y = y0; y < y0 + CHUNK; y++) {
      for (let z = z0; z < z0 + CHUNK; z++) {
        const id = world.getId(x, y, z);
        if (id === 0) continue;
        const baked = bakery.bakeId(id);
        const leaves = nameOf(id).endsWith('_leaves');
        const glow = glowOf(id);
        for (const q of baked.quads) {
          let ao: number[] | null = null;
          if (q.cullface) {
            const v = DIR_VEC[q.cullface];
            const nx = x + v[0];
            const ny = y + v[1];
            const nz = z + v[2];
            const nid = world.getId(nx, ny, nz);
            if (nid !== 0) {
              const nb = bakery.bakeId(nid);
              if (nb.occludes) continue;
              if (baked.fullCube && nb.fullCube && !leaves && nameOf(nid) === nameOf(id)) continue;
            }
            // Ambient occlusion from the layer of blocks in front of the face.
            const axis = v[0] !== 0 ? 0 : v[1] !== 0 ? 1 : 2;
            const t1 = (axis + 1) % 3;
            const t2 = (axis + 2) % 3;
            ao = [];
            for (let c = 0; c < 4; c++) {
              const p = [q.pos[c * 3], q.pos[c * 3 + 1], q.pos[c * 3 + 2]];
              const s1 = p[t1] > 0.5 ? 1 : -1;
              const s2 = p[t2] > 0.5 ? 1 : -1;
              const o1 = [nx, ny, nz];
              const o2 = [nx, ny, nz];
              const o3 = [nx, ny, nz];
              o1[t1] += s1;
              o2[t2] += s2;
              o3[t1] += s1;
              o3[t2] += s2;
              const a = occ(o1[0], o1[1], o1[2]);
              const b = occ(o2[0], o2[1], o2[2]);
              const cc = occ(o3[0], o3[1], o3[2]);
              ao.push(a && b ? 0 : 3 - a - b - cc);
            }
          }
          const out = q.layer === 'translucent' ? trans : solid;
          const base = out.pos.length / 3;
          const tint = q.tint >= 0 && baked.tintColor >= 0 ? tintRGB(baked.tintColor) : null;
          for (let c = 0; c < 4; c++) {
            out.pos.push(x + q.pos[c * 3], y + q.pos[c * 3 + 1], z + q.pos[c * 3 + 2]);
            out.nrm.push(q.normal[0], q.normal[1], q.normal[2]);
            out.glow.push(glow);
            out.uv.push(q.uv[c * 2], q.uv[c * 2 + 1]);
            const l = ao ? AO_LEVELS[ao[c]] : 1;
            if (tint) out.col.push(tint[0] * l, tint[1] * l, tint[2] * l);
            else out.col.push(l, l, l);
          }
          // Corners are TL, TR, BR, BL; counter-clockwise from outside is 0→3→2→1.
          if (ao && ao[0] + ao[2] < ao[1] + ao[3]) out.idx.push(base + 3, base + 2, base + 1, base + 3, base + 1, base);
          else out.idx.push(base, base + 3, base + 2, base, base + 2, base + 1);
        }
      }
    }
  }
  return { solid: solid.finish(), translucent: trans.finish() };
}
