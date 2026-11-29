import { blockName } from '../core/blockstate';
import type { BlockBakery, DecodedTexture } from '../mc/assets';
import { tintFor } from '../mc/model';

const cache = new WeakMap<BlockBakery, Map<string, string>>();
const texCanvas = new WeakMap<DecodedTexture, Map<number, HTMLCanvasElement>>();

function canvasFor(t: DecodedTexture, tint: number | null): HTMLCanvasElement {
  let m = texCanvas.get(t);
  if (!m) {
    m = new Map();
    texCanvas.set(t, m);
  }
  const key = tint ?? -1;
  const hit = m.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = t.width;
  c.height = t.height;
  const data = new Uint8ClampedArray(t.data);
  if (tint !== null) {
    const r = ((tint >> 16) & 255) / 255;
    const g = ((tint >> 8) & 255) / 255;
    const b = (tint & 255) / 255;
    for (let i = 0; i < data.length; i += 4) {
      data[i] *= r;
      data[i + 1] *= g;
      data[i + 2] *= b;
    }
  }
  c.getContext('2d')!.putImageData(new ImageData(data, t.width, t.height), 0, 0);
  m.set(key, c);
  return c;
}

type Affine = [number, number, number, number, number, number];

function drawFace(target: CanvasRenderingContext2D, t: DecodedTexture, tint: number | null, m: Affine, shade: number) {
  const lc = document.createElement('canvas');
  lc.width = 32;
  lc.height = 32;
  const x = lc.getContext('2d')!;
  x.imageSmoothingEnabled = false;
  const s = 16 / t.width;
  x.setTransform(m[0] * s, m[1] * s, m[2] * s, m[3] * s, m[4], m[5]);
  x.drawImage(canvasFor(t, tint), 0, 0);
  if (shade > 0) {
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalCompositeOperation = 'source-atop';
    x.fillStyle = `rgba(20,10,0,${shade})`;
    x.fillRect(0, 0, 32, 32);
  }
  target.drawImage(lc, 0, 0);
}

const FLAT =
  /(_pane|bars|_door|torch|lantern|flower|sapling|_tulip|poppy|dandelion|short_grass|tall_grass|fern|_rail|vine|ladder|chain|bush|roots|_sign|carpet|button|pressure_plate|candle|lever|rod|campfire|_bed$|banner|head$|skull|petals|orchid|allium|bluet|daisy|cornflower|lily|rose|peony|lilac|sunflower|mushroom$|fungus$|sprouts|kelp|seagrass|coral$|coral_fan$|dripleaf|hanging_roots|spore_blossom|azalea$)/;

const K = 15 / 16;
const TOP: Affine = [K, -7.5 / 16, K, 7.5 / 16, 1, 8.5];
const LEFT: Affine = [K, 7.5 / 16, 0, K, 1, 8.5];
const RIGHT: Affine = [K, -7.5 / 16, 0, K, 16, 16];

/** Data URL of a 32×32 block icon (isometric cube, or the flat texture for non-cube blocks). */
export function blockIcon(bakery: BlockBakery, state: string): string {
  let m = cache.get(bakery);
  if (!m) {
    m = new Map();
    cache.set(bakery, m);
  }
  const name = blockName(state);
  const hit = m.get(name);
  if (hit) return hit;

  const [topName, sideName] = bakery.iconTextures(name);
  const images = bakery.atlas.images;
  const top = (topName && images.get(topName)) || null;
  const side = (sideName && images.get(sideName)) || top;
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  const short = name.replace(/^.*:/, '');
  const tint = tintFor(name) >= 0 ? tintFor(name) : null;
  const tintAll = /leaves|vine|lily_pad|short_grass|tall_grass|fern/.test(short);
  const tintTop = tintAll || short === 'grass_block';

  if (!top || !side) {
    ctx.fillStyle = '#c55';
    ctx.fillRect(8, 8, 16, 16);
  } else if (FLAT.test(short)) {
    const t = side;
    ctx.drawImage(canvasFor(t, tintAll ? tint : null), 0, 0, t.width, t.height, 2, 2, 28, 28);
  } else {
    drawFace(ctx, top, tintTop ? tint : null, TOP, 0);
    drawFace(ctx, side, tintAll ? tint : null, LEFT, 0.18);
    drawFace(ctx, side, tintAll ? tint : null, RIGHT, 0.36);
  }
  const url = c.toDataURL();
  m.set(name, url);
  return url;
}
