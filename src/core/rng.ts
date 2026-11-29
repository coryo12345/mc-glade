// Deterministic, position-based randomness so regenerated shapes look identical every time.

export function hash3(x: number, y: number, z: number, seed = 0): number {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (x | 0), 0x85ebca6b);
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h ^ (y | 0), 0xc2b2ae35);
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h ^ (z | 0), 0x27d4eb2f);
  h = (h ^ (h >>> 15)) >>> 0;
  h = Math.imul(h, 0x165667b1);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Uniform float in [0, 1) derived from a position. */
export function rand3(x: number, y: number, z: number, seed = 0): number {
  return hash3(x, y, z, seed) / 4294967296;
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Smooth-ish 2D value noise in [0,1). */
export function valueNoise2(x: number, z: number, scale: number, seed = 0): number {
  const fx = x / scale;
  const fz = z / scale;
  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const tx = fx - x0;
  const tz = fz - z0;
  const sx = tx * tx * (3 - 2 * tx);
  const sz = tz * tz * (3 - 2 * tz);
  const a = rand3(x0, 0, z0, seed);
  const b = rand3(x0 + 1, 0, z0, seed);
  const c = rand3(x0, 0, z0 + 1, seed);
  const d = rand3(x0 + 1, 0, z0 + 1, seed);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

/** Smooth 3D value noise in [0,1). */
export function valueNoise3(x: number, y: number, z: number, scale: number, seed = 0): number {
  const fx = x / scale;
  const fy = y / scale;
  const fz = z / scale;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const z0 = Math.floor(fz);
  const s = (t: number) => t * t * (3 - 2 * t);
  const sx = s(fx - x0);
  const sy = s(fy - y0);
  const sz = s(fz - z0);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => rand3(x0 + dx, y0 + dy, z0 + dz, seed);
  const a = lerp(lerp(c(0, 0, 0), c(1, 0, 0), sx), lerp(c(0, 0, 1), c(1, 0, 1), sx), sz);
  const b = lerp(lerp(c(0, 1, 0), c(1, 1, 0), sx), lerp(c(0, 1, 1), c(1, 1, 1), sx), sz);
  return lerp(a, b, sy);
}
