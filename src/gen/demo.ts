import type { SceneData } from './scene';
import { defaultsFor, type Shape } from './shapes';

/** A small starter village shown on first launch. */
export function demoScene(): SceneData {
  const mk = <T extends Shape>(kind: T['kind'], paletteId: string, over: Partial<T>): T => ({ ...(defaultsFor(kind, paletteId) as T), seed: 7, ...over });
  const cottage = 'preset-oak-cottage';
  const castle = 'preset-stone-castle';
  const shapes: Shape[] = [
    mk('garden', cottage, { cx: 8, cz: -12, radius: 4, style: 'pond' }),
    mk('garden', cottage, { cx: -6, cz: 20, radius: 6, style: 'meadow' }),
    mk('garden', cottage, { cx: 15, cz: 18, radius: 3, style: 'farm' }),
    mk('path', cottage, { points: [[-14, 4], [-2, 4], [6, 10], [22, 10]], width: 3, lamps: true }),
    mk('house', cottage, { x0: -4, z0: -6, x1: 6, z1: 2, floors: 2, chimney: true, details: 'lush', weathering: 1 }),
    // A one-storey wing merged into the cottage: its roof runs into the main roof.
    mk('house', cottage, { x0: -10, z0: -4, x1: -2, z1: 0, floors: 1, roofAxis: 'x', door: false, details: 'cozy', weathering: 1 }),
    mk('house', 'preset-cherry', { x0: 10, z0: 0, x1: 16, z1: 6, roof: 'hip', floors: 1 }),
    mk('garden', 'preset-cherry', { cx: 19, cz: 4, radius: 2, style: 'flowers' }),
    mk('tower', castle, { cx: -16, cz: -6, radius: 4, height: 16, weathering: 2 }),
    mk('wall', castle, { points: [[-16, -6], [-16, 10], [-6, 16]], height: 5, weathering: 2 }),
    mk('wall', cottage, { points: [[10, 14], [20, 14], [20, 22]], style: 'fence' }),
    mk('tree', cottage, { x: 12, z: -6, species: 'oak', height: 6 }),
    mk('tree', cottage, { x: 22, z: 2, species: 'cherry', height: 5 }),
    mk('tree', cottage, { x: -8, z: 8, species: 'birch', height: 7 }),
    mk('tree', cottage, { x: 2, z: 16, species: 'spruce', height: 9 }),
  ];
  shapes.forEach((s, i) => (s.id = `demo${i}`));
  return { version: 1, name: 'Little village', shapes, edits: {} };
}
