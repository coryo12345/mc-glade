import { normalizePalette, type Palette, PRESET_PALETTES } from './core/palette';
import { emptyScene, type SceneData } from './gen/scene';
import { SHAPE_KINDS, withDefaults } from './gen/shapes';

const K_SCENE = 'mcglade.scene';
const K_PALETTES = 'mcglade.palettes';
const K_SETTINGS = 'mcglade.settings';
/** Preset ids the user has already been given (new presets get added to saved palettes once). */
const K_PRESETS_SEEN = 'mcglade.presetsSeen';
const ORIGINAL_PRESETS = ['preset-oak-cottage', 'preset-stone-castle', 'preset-desert', 'preset-cherry', 'preset-nordic', 'preset-gothic', 'preset-brick-harbor'];

export interface Settings {
  mcDir: string;
  version: string;
  packs: string[];
  autoLoad: boolean;
  grid: boolean;
  author: string;
  /** Hour of day, 0–24. */
  time: number;
  weather: 'clear' | 'cloudy' | 'rain' | 'snow' | 'fog';
  clouds: boolean;
  /** Let the sun move by itself. */
  dayCycle: boolean;
}

export function loadSettings(): Settings {
  const def: Settings = {
    mcDir: '', version: '', packs: [], autoLoad: true, grid: true, author: '', time: 10.5, weather: 'clear', clouds: true, dayCycle: false,
  };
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
    if (Array.isArray(raw) && raw.length) {
      const list = raw.map(normalizePalette);
      // Add presets introduced since the palettes were saved, but not ones the user deleted.
      let seen: string[] | null = null;
      try {
        const s = JSON.parse(localStorage.getItem(K_PRESETS_SEEN) || 'null');
        if (Array.isArray(s)) seen = s;
      } catch {
        /* ignore */
      }
      // Palettes saved before this key existed had the original seven presets.
      seen ??= ORIGINAL_PRESETS;
      PRESET_PALETTES.forEach((p, i) => {
        if (seen!.includes(p.id) || list.some((q) => q.id === p.id)) return;
        // Insert next to the preset it follows in the built-in order, so new presets near the
        // top of the list also show up near the top of yours.
        let at = 0;
        for (let j = i - 1; j >= 0; j--) {
          const k = list.findIndex((q) => q.id === PRESET_PALETTES[j].id);
          if (k >= 0) {
            at = k + 1;
            break;
          }
        }
        list.splice(at, 0, normalizePalette(JSON.parse(JSON.stringify(p))));
      });
      markPresetsSeen();
      return list;
    }
  } catch {
    /* fall through */
  }
  markPresetsSeen();
  return JSON.parse(JSON.stringify(PRESET_PALETTES));
}

function markPresetsSeen(): void {
  try {
    localStorage.setItem(K_PRESETS_SEEN, JSON.stringify(PRESET_PALETTES.map((p) => p.id)));
  } catch {
    /* storage full or unavailable */
  }
}

export function savePalettes(p: Palette[]): void {
  localStorage.setItem(K_PALETTES, JSON.stringify(p));
}

export function loadScene(): SceneData {
  try {
    const raw = JSON.parse(localStorage.getItem(K_SCENE) || 'null');
    if (raw && raw.version === 1 && Array.isArray(raw.shapes)) {
      return normalizeScene(raw, PRESET_PALETTES[0].id);
    }
  } catch {
    /* fall through */
  }
  return emptyScene();
}

/** Validate a scene from storage or a file, filling in parameters added in newer versions. */
export function normalizeScene(raw: Partial<SceneData>, fallbackPaletteId: string): SceneData {
  return {
    version: 1,
    name: typeof raw.name === 'string' ? raw.name : 'Untitled',
    shapes: (Array.isArray(raw.shapes) ? raw.shapes : [])
      .filter((s) => s && SHAPE_KINDS.includes(s.kind))
      .map((s) => withDefaults(s, fallbackPaletteId)),
    edits: raw.edits && typeof raw.edits === 'object' ? raw.edits : {},
  };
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
