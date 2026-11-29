import { normalizePalette, type Palette, PRESET_PALETTES } from './core/palette';
import { emptyScene, type SceneData } from './gen/scene';

const K_SCENE = 'mcglade.scene';
const K_PALETTES = 'mcglade.palettes';
const K_SETTINGS = 'mcglade.settings';

export interface Settings {
  mcDir: string;
  version: string;
  packs: string[];
  autoLoad: boolean;
  grid: boolean;
  author: string;
}

export function loadSettings(): Settings {
  const def: Settings = { mcDir: '', version: '', packs: [], autoLoad: true, grid: true, author: '' };
  try {
    return { ...def, ...JSON.parse(localStorage.getItem(K_SETTINGS) || '{}') };
  } catch {
    return def;
  }
}

export function saveSettings(s: Settings): void {
  localStorage.setItem(K_SETTINGS, JSON.stringify(s));
}

export function loadPalettes(): Palette[] {
  try {
    const raw = JSON.parse(localStorage.getItem(K_PALETTES) || 'null');
    if (Array.isArray(raw) && raw.length) return raw.map(normalizePalette);
  } catch {
    /* fall through */
  }
  return JSON.parse(JSON.stringify(PRESET_PALETTES));
}

export function savePalettes(p: Palette[]): void {
  localStorage.setItem(K_PALETTES, JSON.stringify(p));
}

export function loadScene(): SceneData {
  try {
    const raw = JSON.parse(localStorage.getItem(K_SCENE) || 'null');
    if (raw && raw.version === 1 && Array.isArray(raw.shapes)) return { ...emptyScene(), ...raw };
  } catch {
    /* fall through */
  }
  return emptyScene();
}

export function saveScene(s: SceneData): void {
  try {
    localStorage.setItem(K_SCENE, JSON.stringify(s));
  } catch {
    /* quota — ignore */
  }
}

/** Project file: scene plus the palettes it references. */
export interface ProjectFile {
  format: 'mc-glade';
  version: 1;
  scene: SceneData;
  palettes: Palette[];
}

export function downloadBlob(data: BlobPart, filename: string, type = 'application/octet-stream'): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function pickFiles(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.click();
  });
}
