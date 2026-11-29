import {
  type Atlas,
  BlockBakery,
  buildAtlas,
  decodePng,
  type DecodedTexture,
  emptyRaw,
  extractZip,
  fallbackBlockNames,
  fallbackTextures,
  type RawAssets,
} from './assets';

export interface InstallInfo {
  dir: string;
  defaultDir: string;
  exists: boolean;
  versions: { id: string; type: string; releaseTime: string | null; inheritsFrom: string | null; jarVersion: string }[];
  resourcePacks: string[];
}

export type Progress = (message: string, fraction?: number) => void;

export async function fetchInstallInfo(dir?: string): Promise<InstallInfo | null> {
  try {
    const res = await fetch(`/api/mc/info${dir ? `?dir=${encodeURIComponent(dir)}` : ''}`);
    if (!res.ok) return null;
    return (await res.json()) as InstallInfo;
  } catch {
    return null;
  }
}

async function fetchBytes(url: string, label: string, progress: Progress): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${label}: ${res.status} ${await res.text()}`);
  const total = Number(res.headers.get('Content-Length')) || 0;
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  // Collect chunks rather than trusting Content-Length (it is the encoded size when the
  // response is compressed, and may be absent).
  const chunks: Uint8Array[] = [];
  const reader = res.body.getReader();
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (total) progress(`Downloading ${label}…`, Math.min(1, got / total));
  }
  const out = new Uint8Array(got);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

export async function loadFromInstall(dir: string, version: string, packs: string[], progress: Progress): Promise<BlockBakery> {
  const raw = emptyRaw();
  const q = (extra: string) => `dir=${encodeURIComponent(dir)}&${extra}`;
  const jar = await fetchBytes(`/api/mc/jar?${q(`version=${encodeURIComponent(version)}`)}`, `Minecraft ${version}`, progress);
  progress('Unpacking client jar…');
  await tick();
  extractZip(jar, raw, `Minecraft ${version}`);
  for (const p of packs) {
    const zip = await fetchBytes(`/api/mc/resourcepack?${q(`name=${encodeURIComponent(p)}`)}`, p, progress);
    progress(`Unpacking ${p}…`);
    await tick();
    extractZip(zip, raw, p);
  }
  return bakeryFromRaw(raw, progress);
}

/** Load from user-picked files: a client .jar first, then resource pack .zips in order. */
export async function loadFromFiles(files: File[], progress: Progress): Promise<BlockBakery> {
  const raw = emptyRaw();
  const sorted = [...files].sort((a, b) => Number(b.name.endsWith('.jar')) - Number(a.name.endsWith('.jar')));
  for (const f of sorted) {
    progress(`Reading ${f.name}…`);
    await tick();
    extractZip(new Uint8Array(await f.arrayBuffer()), raw, f.name);
  }
  if (raw.blockstates.size === 0) throw new Error('No block assets found. Pick a Minecraft client .jar (e.g. .minecraft/versions/1.21.4/1.21.4.jar).');
  return bakeryFromRaw(raw, progress);
}

export async function bakeryFromRaw(raw: RawAssets, progress: Progress): Promise<BlockBakery> {
  const decoded = new Map<string, DecodedTexture>();
  const entries = [...raw.textures.entries()];
  const BATCH = 64;
  for (let i = 0; i < entries.length; i += BATCH) {
    progress('Decoding textures…', i / entries.length);
    const batch = entries.slice(i, i + BATCH);
    const results = await Promise.all(batch.map(([, bytes]) => decodePng(bytes).catch(() => null)));
    batch.forEach(([name], j) => {
      const r = results[j];
      if (r) decoded.set(name, r);
    });
  }
  progress('Building texture atlas…');
  await tick();
  const atlas: Atlas = buildAtlas(decoded);
  raw.textures.clear(); // PNG bytes no longer needed
  return new BlockBakery(raw, atlas);
}

export function fallbackBakery(): BlockBakery {
  return new BlockBakery(null, buildAtlas(fallbackTextures(fallbackBlockNames())));
}

const tick = () => new Promise((r) => setTimeout(r, 0));
