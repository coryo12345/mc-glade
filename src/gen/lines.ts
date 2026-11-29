import type { Pt } from './shapes';

export function distToSegment(px: number, pz: number, a: Pt, b: Pt): number {
  const vx = b[0] - a[0];
  const vz = b[1] - a[1];
  const len2 = vx * vx + vz * vz;
  let t = len2 === 0 ? 0 : ((px - a[0]) * vx + (pz - a[1]) * vz) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a[0] + t * vx), pz - (a[1] + t * vz));
}

export function distToPolyline(px: number, pz: number, pts: Pt[]): number {
  if (pts.length === 1) return Math.hypot(px - pts[0][0], pz - pts[0][1]);
  let d = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) d = Math.min(d, distToSegment(px, pz, pts[i], pts[i + 1]));
  return d;
}

/**
 * Cells covered by a thick polyline. The +0.21 slack makes 1-wide diagonal lines 4-connected
 * (no corner-only gaps) while straight lines stay exactly `width` cells wide.
 */
export function polylineCells(pts: Pt[], width: number, extra = 0): Map<string, { x: number; z: number; d: number }> {
  const out = new Map<string, { x: number; z: number; d: number }>();
  if (pts.length === 0) return out;
  const half = width / 2 + 0.21 + extra;
  const pad = Math.ceil(half) + 1;
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of pts) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  // Odd widths centre on block centres; even widths centre on block edges.
  const off = width % 2 === 0 ? 0.5 : 0;
  const shifted: Pt[] = pts.map(([x, z]) => [x + off, z + off]);
  for (let x = minX - pad; x <= maxX + pad; x++) {
    for (let z = minZ - pad; z <= maxZ + pad; z++) {
      const d = distToPolyline(x, z, shifted);
      if (d <= half) out.set(`${x},${z}`, { x, z, d });
    }
  }
  return out;
}
