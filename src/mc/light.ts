import { blockName, parseState } from '../core/blockstate';

export interface LightInfo {
  /** Minecraft light level 1–15. */
  level: number;
  /** Glow colour 0xRRGGBB. */
  color: number;
}

const WARM = 0xffb661;
const SOUL = 0x7fe6ff;

const cache = new Map<string, LightInfo | null>();

/** Light emitted by a block state, or null. Used for night glow and point lights. */
export function lightOf(state: string): LightInfo | null {
  const hit = cache.get(state);
  if (hit !== undefined) return hit;
  const r = compute(state);
  cache.set(state, r);
  return r;
}

function compute(state: string): LightInfo | null {
  const n = blockName(state).replace(/^minecraft:/, '');
  const props = parseState(state).props;
  const off = props.lit === 'false';
  if (/^soul_(lantern|torch|wall_torch|fire)$/.test(n)) return { level: 10, color: SOUL };
  if (n === 'soul_campfire') return off ? null : { level: 10, color: SOUL };
  if (n === 'campfire') return off ? null : { level: 15, color: 0xffa040 };
  if (/^(lantern|torch|wall_torch|glowstone|shroomlight|jack_o_lantern|fire|lava|lava_cauldron)$/.test(n)) return { level: 15, color: WARM };
  if (n === 'sea_lantern' || n === 'beacon' || n === 'conduit') return { level: 15, color: 0xd2f4ff };
  if (n === 'end_rod') return { level: 14, color: 0xf3ecff };
  if (n === 'ochre_froglight') return { level: 15, color: 0xffe8a0 };
  if (n === 'verdant_froglight') return { level: 15, color: 0xd8ffb0 };
  if (n === 'pearlescent_froglight') return { level: 15, color: 0xffd6f2 };
  if (n === 'redstone_lamp') return props.lit === 'true' ? { level: 15, color: WARM } : null;
  if (n === 'redstone_torch' || n === 'redstone_wall_torch') return off ? null : { level: 7, color: 0xff3a1e };
  if (/candle$/.test(n)) return props.lit === 'true' ? { level: 3 * Number(props.candles ?? 1), color: WARM } : null;
  if (n === 'glow_lichen') return { level: 7, color: 0xb4ffe0 };
  if (n === 'copper_lantern' || /_copper_lantern$/.test(n)) return { level: 15, color: 0xc8ffd0 };
  if (n === 'copper_torch' || n === 'copper_wall_torch') return { level: 14, color: 0xc8ffd0 };
  return null;
}
