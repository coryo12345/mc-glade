import { blockName, isDoor, isSlab, isStairs, OPPOSITE, type Dir, withProps } from './core/blockstate';
import { normalizePalette, type Palette, PRESET_PALETTES } from './core/palette';
import { type Bounds, packKey, unpackKey, VoxelWorld } from './core/voxels';
import { DEFAULT_DATA_VERSION, exportLitematic, exportSponge } from './export/litematic';
import { defaultFeature, type Feature, FEATURE_INFO, FEATURE_KINDS, featureBounds, type FeatureHost, type FeatureKind, featureProblem, placementAt, type Side } from './gen/features';
import { SceneBuilder, type SceneData } from './gen/scene';
import { shuffleStyle } from './gen/variation';
import {
  clamp,
  defaultsFor,
  getHandles,
  type Handle,
  moveHandle,
  newId,
  type Pt,
  radiusFor,
  SHAPE_KINDS,
  type Shape,
  type ShapeKind,
  translateShape,
} from './gen/shapes';
import type { BlockBakery } from './mc/assets';
import type { ResolvedInterior } from './gen/interior/layout';
import type { Space } from './gen/interior/space';
import { InteriorEditor } from './interior-editor';
import type { View } from './render/view';
import { loadPalettes, loadScene, loadSettings, normalizeScene, type ProjectFile, saveScene, savePalettes, saveSettings, type Settings } from './storage';

export type ToolId = 'select' | 'house' | 'tower' | 'wall' | 'path' | 'tree' | 'garden' | 'attach' | 'block' | 'erase';

/** `key` is the number-row shortcut, `letter` the mnemonic one. */
export const TOOLS: { id: ToolId; label: string; key: string; letter: string; hint: string }[] = [
  { id: 'select', label: 'Select', key: '1', letter: 'V', hint: 'Click a building to select it. Drag the handles to reshape, ◆ to move. Del removes, Ctrl+D duplicates, R rerolls, Shift+R shuffles the style.' },
  { id: 'house', label: 'House', key: '2', letter: 'H', hint: 'Drag on the ground to lay out a house footprint. Click once for a default-sized house.' },
  { id: 'tower', label: 'Tower', key: '3', letter: 'T', hint: 'Click for the centre and drag outwards to set the radius.' },
  { id: 'wall', label: 'Wall', key: '4', letter: 'L', hint: 'Click to add wall corners. Double-click or Enter to finish, Esc to stop. Hold Shift to snap to 45°.' },
  { id: 'path', label: 'Path', key: '5', letter: 'P', hint: 'Click to add path points. Double-click or Enter to finish. Hold Shift to snap to 45°.' },
  { id: 'tree', label: 'Tree', key: '6', letter: 'O', hint: 'Click to plant a tree.' },
  { id: 'garden', label: 'Garden', key: '7', letter: 'N', hint: 'Click for the centre and drag outwards: meadows, flower beds, farms and ponds.' },
  { id: 'attach', label: 'Attach', key: '8', letter: 'C', hint: "Click a wall or roof to attach the chosen feature. Press C again (or Shift+1–7) to switch feature; drag a feature's green handle to slide it." },
  { id: 'block', label: 'Block', key: '9', letter: 'B', hint: 'Click to place the chosen block. Shift+click erases, Alt+click picks a block.' },
  { id: 'erase', label: 'Erase', key: '0', letter: 'X', hint: 'Click or drag over blocks to remove them.' },
];

type Event = 'scene' | 'selection' | 'tool' | 'assets' | 'palettes' | 'status' | 'block' | 'environment' | 'interior';

interface Drag {
  kind: 'create' | 'handle' | 'erase' | 'group';
  shapeId?: string;
  handleId?: string;
  start?: Pt;
  /** Group move: last ground cell under the pointer. */
  at?: Pt;
  moved?: boolean;
  last?: string;
}

export class App {
  scene: SceneData;
  palettes: Palette[];
  settings: Settings;
  activePaletteId: string;
  tool: ToolId = 'house';
  selectedId: string | null = null;
  /** Several shapes selected at once (Ctrl+A, Shift+click). Empty unless two or more are. */
  group = new Set<string>();
  /** Attached feature selected within the selected building. */
  selectedFeatureId: string | null = null;
  /** Feature the Attach tool places, and the parameters it starts with. */
  featureKind: FeatureKind = 'porch';
  featureTemplates = Object.fromEntries(FEATURE_KINDS.map((k) => [k.id, defaultFeature(k.id)])) as Record<FeatureKind, Feature>;
  /** packed key → attached feature id. */
  featureAt = new Map<number, string>();
  blockState = 'minecraft:stone_bricks';
  /** Parameter templates for newly created shapes. */
  templates: Record<ShapeKind, Shape>;
  world = new VoxelWorld();
  owner = new Map<number, string>();
  /** Roof and chimney blocks (cut away in the interior editor's dollhouse view). */
  roofCells = new Set<number>();
  /** Looking inside a building: dollhouse and floor plan views, room and stair tools. */
  readonly interior = new InteriorEditor(this);
  /** Positions where a manual edit covers a shape-generated block. */
  private shadowed = new Set<number>();
  status = '';
  statusProgress: number | null = null;

  private builder: SceneBuilder;
  private listeners = new Map<Event, Set<() => void>>();
  private history: string[] = [];
  private future: string[] = [];
  private committed: string;
  private dirty = true;
  private drag: Drag | null = null;
  private drawingId: string | null = null;
  private hoverHandle: string | null = null;
  private saveTimer = 0;

  constructor(
    readonly view: View,
    public bakery: BlockBakery,
  ) {
    this.settings = loadSettings();
    this.palettes = loadPalettes();
    this.scene = loadScene();
    this.activePaletteId = this.palettes[0]?.id ?? PRESET_PALETTES[0].id;
    this.templates = Object.fromEntries(
      SHAPE_KINDS.map((k) => [k, defaultsFor(k, this.activePaletteId)]),
    ) as Record<ShapeKind, Shape>;
    this.builder = new SceneBuilder((s) => this.isSolid(s));
    this.committed = JSON.stringify(this.scene);
    view.setBakery(bakery);
    view.setGridVisible(this.settings.grid);
    this.applyEnvironment();
    view.onFrame = () => this.onFrame();
    this.bindInput();
    this.rebuild();
    view.frameBounds(this.world.bounds());
  }

  // ---- events ---------------------------------------------------------------------------------

  on(ev: Event, fn: () => void): void {
    if (!this.listeners.has(ev)) this.listeners.set(ev, new Set());
    this.listeners.get(ev)!.add(fn);
  }

  emit(ev: Event): void {
    this.listeners.get(ev)?.forEach((fn) => fn());
  }

  setStatus(msg: string, progress: number | null = null): void {
    this.status = msg;
    this.statusProgress = progress;
    this.emit('status');
  }

  // ---- assets ---------------------------------------------------------------------------------

  setBakery(b: BlockBakery): void {
    this.bakery = b;
    this.builder = new SceneBuilder((s) => this.isSolid(s));
    this.view.setBakery(b);
    this.dirty = true;
    this.emit('assets');
  }

  private isSolid(state: string): boolean {
    if (!this.bakery.hasAssets) return !/(_stairs|_slab|_fence|_wall|_pane|bars|door|leaves|lantern|torch)/.test(state);
    const b = this.bakery.bake(state);
    return b.occludes || (b.fullCube && !blockName(state).endsWith('_leaves'));
  }

  get dataVersion(): number {
    return this.bakery.dataVersion ?? DEFAULT_DATA_VERSION;
  }

  saveSettings(): void {
    saveSettings(this.settings);
  }

  // ---- environment ----------------------------------------------------------------------------

  /** Change time of day / weather / clouds and remember the choice. */
  setEnvironment(change: Partial<Pick<Settings, 'time' | 'weather' | 'clouds' | 'dayCycle'>>): void {
    Object.assign(this.settings, change);
    this.applyEnvironment();
    this.saveSettings();
    this.emit('environment');
  }

  private applyEnvironment(): void {
    const env = this.view.env;
    const s = this.settings;
    env.time = ((Number(s.time) % 24) + 24) % 24;
    env.weather = s.weather;
    env.clouds = s.clouds;
    env.dayCycle = s.dayCycle;
  }

  // ---- scene & history ------------------------------------------------------------------------

  get paletteMap(): Map<string, Palette> {
    return new Map(this.palettes.map((p) => [p.id, p]));
  }

  invalidate(): void {
    this.dirty = true;
  }

  private onFrame(): void {
    if (this.dirty) this.rebuild();
    this.updateOverlays();
    this.interior.frame();
  }

  /** A building's resolved floors and rooms (from the last build). */
  interiorOf(id: string): ResolvedInterior | null {
    return this.builder.interiorOf(id);
  }

  interiorSpace(id: string): Space | null {
    return this.builder.interiorSpace(id);
  }

  rebuild(): void {
    this.dirty = false;
    const res = this.builder.build(this.scene, this.paletteMap);
    this.world = res.world;
    this.owner = res.owner;
    this.featureAt = res.feature;
    this.shadowed = res.shadowed;
    this.roofCells = res.roof;
    this.view.setWorld(res.world);
    this.view.setFx(res.fx);
    this.emit('scene');
  }

  /** Record an undo step if the scene changed since the last commit. */
  commit(): void {
    const now = JSON.stringify(this.scene);
    if (now === this.committed) return;
    this.history.push(this.committed);
    if (this.history.length > 200) this.history.shift();
    this.future = [];
    this.committed = now;
    this.scheduleSave();
    this.invalidate();
  }

  undo(): void {
    this.finishDrawing();
    const prev = this.history.pop();
    if (!prev) return;
    this.future.push(this.committed);
    this.restore(prev);
  }

  redo(): void {
    const next = this.future.pop();
    if (!next) return;
    this.history.push(this.committed);
    this.restore(next);
  }

  get canUndo(): boolean {
    return this.history.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  private restore(json: string): void {
    this.drag = null;
    this.drawingId = null;
    this.scene = JSON.parse(json);
    this.committed = json;
    if (this.selectedId && !this.shape(this.selectedId)) this.select(null);
    for (const id of this.group) if (!this.shape(id)) this.group.delete(id);
    this.normalizeGroup();
    this.scheduleSave();
    this.invalidate();
    this.emit('selection');
  }

  private scheduleSave(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => saveScene(this.scene), 400);
  }

  newScene(): void {
    this.finishDrawing();
    this.scene = { version: 1, name: 'Untitled', shapes: [], edits: {} };
    this.select(null);
    this.commit();
  }

  loadProject(p: ProjectFile): void {
    if (!p.scene || !Array.isArray(p.scene.shapes)) throw new Error('The project has no scene');
    this.finishDrawing();
    for (const raw of Array.isArray(p.palettes) ? p.palettes : []) {
      if (!raw || typeof raw.id !== 'string') continue;
      const pal = normalizePalette({ ...raw, name: typeof raw.name === 'string' ? raw.name : raw.id });
      const existing = this.palettes.findIndex((x) => x.id === pal.id);
      if (existing === -1) this.palettes.push(pal);
      else this.palettes[existing] = pal;
    }
    this.savePalettes();
    this.scene = normalizeScene(p.scene, this.activePaletteId);
    this.select(null);
    this.commit();
    this.rebuild();
    this.view.frameBounds(this.world.bounds());
  }

  projectFile(): ProjectFile {
    const used = new Set(this.scene.shapes.map((s) => s.paletteId));
    return { format: 'mc-glade', version: 1, scene: this.scene, palettes: this.palettes.filter((p) => used.has(p.id)) };
  }

  shape(id: string | null): Shape | undefined {
    return id ? this.scene.shapes.find((s) => s.id === id) : undefined;
  }

  get selected(): Shape | undefined {
    return this.shape(this.selectedId);
  }

  select(id: string | null, featureId: string | null = null): void {
    if (this.interior.active && id !== this.interior.shapeId) this.interior.exit();
    if (this.selectedId === id && this.selectedFeatureId === featureId && !this.group.size) return;
    this.group.clear();
    this.selectedId = id;
    this.selectedFeatureId = id ? featureId : null;
    this.emit('selection');
  }

  /** Ids of everything selected: the group, or the single selected shape. */
  get selectedIds(): string[] {
    if (this.group.size) return [...this.group];
    return this.selectedId ? [this.selectedId] : [];
  }

  /** Select every shape in the scene (Ctrl/Cmd+A). */
  selectAll(): void {
    this.finishDrawing();
    const ids = this.scene.shapes.map((s) => s.id);
    if (ids.length <= 1) return this.select(ids[0] ?? null);
    this.selectedId = null;
    this.selectedFeatureId = null;
    this.group = new Set(ids);
    this.emit('selection');
  }

  /** Add a shape to the selection, or take it out (Shift+click). */
  toggleSelected(id: string): void {
    const ids = new Set(this.selectedIds);
    if (ids.has(id)) ids.delete(id);
    else ids.add(id);
    this.selectedId = null;
    this.selectedFeatureId = null;
    this.group = ids;
    this.normalizeGroup();
    this.emit('selection');
  }

  /** A group of one is just a normal selection. */
  private normalizeGroup(): void {
    if (this.group.size === 1) {
      this.selectedId = [...this.group][0];
      this.group.clear();
    }
  }

  /** Remove every selected shape. */
  deleteSelected(): void {
    const ids = new Set(this.selectedIds);
    if (!ids.size) return;
    if (this.drawingId && ids.has(this.drawingId)) this.drawingId = null;
    this.scene.shapes = this.scene.shapes.filter((s) => !ids.has(s.id));
    this.select(null);
    this.commit();
  }

  /** Set one parameter (palette, seed…) on every selected shape that has it, as one undo step. */
  updateSelected(key: string, value: unknown | (() => unknown)): void {
    for (const id of this.selectedIds) {
      const s = this.shape(id) as unknown as Record<string, unknown> | undefined;
      if (s && key in s) s[key] = typeof value === 'function' ? (value as () => unknown)() : value;
    }
    this.commit();
    this.emit('selection');
  }

  /** Move every selected shape by (dx, dz). */
  translateSelected(dx: number, dz: number): void {
    if (!dx && !dz) return;
    for (const id of this.selectedIds) {
      const s = this.shape(id);
      if (s) translateShape(s, dx, dz);
    }
    this.invalidate();
  }

  private boundsCache: { world: VoxelWorld; key: string; b: Bounds | null } | null = null;

  /** Bounds of all blocks belonging to any of these shapes (cached until the world changes). */
  boundsOf(ids: string[]): Bounds | null {
    const key = ids.join(',');
    if (this.boundsCache && this.boundsCache.world === this.world && this.boundsCache.key === key) return this.boundsCache.b;
    const b = this.computeBounds(ids);
    this.boundsCache = { world: this.world, key, b };
    return b;
  }

  private computeBounds(ids: string[]): Bounds | null {
    const want = new Set(ids);
    let b: Bounds | null = null;
    for (const [k, owner] of this.owner) {
      if (!want.has(owner)) continue;
      const [x, y, z] = unpackKey(k);
      if (!b) b = { min: [x, y, z], max: [x, y, z] };
      else {
        b.min = [Math.min(b.min[0], x), Math.min(b.min[1], y), Math.min(b.min[2], z)];
        b.max = [Math.max(b.max[0], x), Math.max(b.max[1], y), Math.max(b.max[2], z)];
      }
    }
    return b;
  }

  // ---- attached features ----------------------------------------------------------------------

  setFeatureKind(k: FeatureKind): void {
    this.featureKind = k;
    if (this.tool !== 'attach') this.setTool('attach');
    else this.emit('tool');
  }

  cycleFeatureKind(delta: number): void {
    const i = FEATURE_KINDS.findIndex((k) => k.id === this.featureKind);
    this.setFeatureKind(FEATURE_KINDS[(i + delta + FEATURE_KINDS.length) % FEATURE_KINDS.length].id);
  }

  /** Building (house or tower) under a block, if any. */
  private hostAt(x: number, y: number, z: number): FeatureHost | undefined {
    const s = this.shape(this.owner.get(packKey(x, y, z)) ?? null);
    return s && (s.kind === 'house' || s.kind === 'tower') ? s : undefined;
  }

  /** The feature the Attach tool would place for a hovered block. */
  private featureFor(host: FeatureHost, hit: { x: number; y: number; z: number; normal: [number, number, number] }): Feature {
    return { ...this.featureTemplates[this.featureKind], ...placementAt(host, this.featureKind, hit) };
  }

  /** Attach a feature. Without a position (from the sidebar) it goes on the front, centred. */
  addFeature(host: FeatureHost, kind: FeatureKind, place: Partial<Feature> = {}): void {
    const problem = featureProblem(host, kind);
    if (problem) {
      this.setStatus(problem);
      return;
    }
    if (place.side === undefined) {
      const lenOf = (sd: Side) => (host.kind === 'tower' ? 2 * host.radius + 1 : sd === 'north' || sd === 'south' ? Math.abs(host.x1 - host.x0) + 1 : Math.abs(host.z1 - host.z0) + 1);
      let side: Side = host.kind === 'house' && host.door ? host.doorSide : 'south';
      if (kind === 'dormer' && host.kind === 'house') {
        const W = Math.abs(host.x1 - host.x0) + 1;
        const D = Math.abs(host.z1 - host.z0) + 1;
        const axis = host.roofAxis === 'auto' ? (W >= D ? 'x' : 'z') : host.roofAxis;
        if (host.roof === 'gable') side = axis === 'x' ? (side === 'north' ? 'north' : 'south') : side === 'west' ? 'west' : 'east';
      }
      place = { side, at: Math.floor((lenOf(side) - 1) / 2), ...place };
      if (kind === 'balcony' || kind === 'turret') place.level = 2;
    }
    const f: Feature = { ...this.featureTemplates[kind], ...place, kind, id: defaultFeature(kind).id };
    host.features.push(f);
    this.commit();
    this.select(host.id, f.id);
    this.emit('selection');
  }

  removeFeature(host: FeatureHost, id: string): void {
    host.features = host.features.filter((f) => f.id !== id);
    if (this.selectedFeatureId === id) this.selectedFeatureId = null;
    this.commit();
    this.emit('selection');
  }

  selectFeature(id: string | null): void {
    if (this.selectedFeatureId === id) return;
    this.selectedFeatureId = id;
    this.emit('selection');
  }

  /** Change a feature parameter (on a building, or on the Attach tool's template). */
  updateFeatureParam(host: FeatureHost | null, f: Feature, key: string, value: unknown, final = true): void {
    (f as unknown as Record<string, unknown>)[key] = value;
    if (final && host) this.commit();
    this.invalidate();
  }

  /** New random seed for the selected shape. */
  reroll(): void {
    this.updateSelected('seed', () => Math.floor(Math.random() * 1e6));
  }

  /** Random roof, details and attached features for the selected building. */
  shuffleSelected(): void {
    const shapes = this.selectedIds.map((id) => this.shape(id)).filter((s): s is Shape => !!s);
    if (!shapes.length) return;
    for (const s of shapes) shuffleStyle(s);
    this.selectedFeatureId = null;
    this.commit();
    this.emit('selection');
  }

  setTool(t: ToolId): void {
    this.interior.exit();
    if (this.tool === t) return;
    this.finishDrawing();
    this.tool = t;
    this.emit('tool');
  }

  /**
   * Apply a parameter change to the selected shape (or the template for new shapes). Pass
   * `final = false` for intermediate values (slider drags) so they don't each become an undo step.
   */
  updateShapeParam(target: Shape, key: string, value: unknown, final = true): void {
    (target as unknown as Record<string, unknown>)[key] = value;
    if (final && this.shape(target.id)) this.commit();
    this.invalidate();
  }

  deleteShape(id: string): void {
    if (this.drawingId === id) this.drawingId = null;
    this.scene.shapes = this.scene.shapes.filter((s) => s.id !== id);
    if (this.selectedId === id) this.select(null);
    this.commit();
  }

  duplicateSelected(): void {
    const ids = this.selectedIds;
    if (!ids.length) return;
    // Copies keep their arrangement and land just east of the originals.
    const b = this.boundsOf(ids);
    const dx = b ? b.max[0] - b.min[0] + 3 : 6;
    const copies: string[] = [];
    for (const id of ids) {
      const s = this.shape(id);
      if (!s) continue;
      const copy = JSON.parse(JSON.stringify(s)) as Shape;
      copy.id = newId();
      translateShape(copy, dx, 0);
      this.scene.shapes.push(copy);
      copies.push(copy.id);
    }
    this.commit();
    if (copies.length === 1) this.select(copies[0]);
    else {
      this.select(null);
      this.group = new Set(copies);
      this.emit('selection');
    }
  }

  moveShapeOrder(id: string, delta: number): void {
    const i = this.scene.shapes.findIndex((s) => s.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= this.scene.shapes.length) return;
    const arr = this.scene.shapes;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    this.commit();
    this.emit('scene');
  }

  shapeBounds(id: string): Bounds | null {
    let b: Bounds | null = null;
    for (const [k, owner] of this.owner) {
      if (owner !== id) continue;
      const [x, y, z] = unpackKey(k);
      if (!b) b = { min: [x, y, z], max: [x, y, z] };
      else {
        b.min = [Math.min(b.min[0], x), Math.min(b.min[1], y), Math.min(b.min[2], z)];
        b.max = [Math.max(b.max[0], x), Math.max(b.max[1], y), Math.max(b.max[2], z)];
      }
    }
    return b;
  }

  clearEdits(): void {
    this.scene.edits = {};
    this.commit();
  }

  // ---- palettes -------------------------------------------------------------------------------

  palette(id: string): Palette | undefined {
    return this.palettes.find((p) => p.id === id);
  }

  savePalettes(): void {
    savePalettes(this.palettes);
    this.invalidate();
    this.emit('palettes');
  }

  // ---- export ---------------------------------------------------------------------------------

  exportBytes(format: 'litematic' | 'schem', name: string, author: string): Uint8Array {
    const opts = { name, author, dataVersion: this.dataVersion, description: `${this.scene.shapes.length} shapes, made with MC Glade` };
    return format === 'litematic' ? exportLitematic(this.world, opts) : exportSponge(this.world, opts);
  }

  // ---- input ----------------------------------------------------------------------------------

  private ndc(e: { clientX: number; clientY: number }): [number, number] {
    const r = this.view.canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1];
  }

  private groundCell(e: PointerEvent | MouseEvent, y: number): Pt | null {
    const p = this.view.planePoint(...this.ndc(e), y);
    return p ? [Math.floor(p.x), Math.floor(p.z)] : null;
  }

  private bindInput(): void {
    const c = this.view.canvas;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.view.walk.active) return;
      c.setPointerCapture(e.pointerId);
      if (this.interior.active) this.interior.pointerDown(this.ndc(e), e);
      else this.pointerDown(e);
    });
    c.addEventListener('pointermove', (e) => {
      if (this.view.walk.active) return;
      if (this.interior.active) this.interior.pointerMove(this.ndc(e));
      else this.pointerMove(e);
    });
    c.addEventListener('pointerup', (e) => {
      if (e.button !== 0) return;
      if (this.interior.active) this.interior.pointerUp();
      else this.pointerUp();
    });
    c.addEventListener('pointercancel', () => {
      if (this.interior.active) this.interior.cancelDrag();
      else this.pointerUp();
    });
    c.addEventListener('pointerleave', () => {
      if (!this.drag) this.lastPointer = null;
    });
    c.addEventListener('dblclick', () => {
      if (this.drawingId && !this.view.walk.active) this.finishDrawing();
    });
    window.addEventListener('keydown', (e) => this.keyDown(e));
    window.addEventListener('keyup', (e) => this.view.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.view.keys.clear());
  }

  private lastPointer: PointerEvent | null = null;

  private pointerDown(e: PointerEvent): void {
    this.lastPointer = e;
    // Handles of the selected shape take priority in every tool.
    const sel = this.selected;
    if (sel && !this.drawingId) {
      const h = this.view.pickHandle(e.clientX, e.clientY);
      if (h) {
        this.drag = { kind: 'handle', shapeId: sel.id, handleId: h };
        return;
      }
    }
    // A selected group has one ◆ handle that moves everything.
    if (this.group.size && this.view.pickHandle(e.clientX, e.clientY) === 'group') {
      const cell = this.groundCell(e, this.groupBaseY());
      if (cell) this.drag = { kind: 'group', at: cell };
      return;
    }
    switch (this.tool) {
      case 'select': {
        const hit = this.view.raycastBlock(...this.ndc(e));
        const k = hit && !hit.ground ? packKey(hit.x, hit.y, hit.z) : -1;
        const id = this.owner.get(k);
        if (e.shiftKey) {
          if (id) this.toggleSelected(id);
        } else this.select(id ?? null, this.featureAt.get(k) ?? null);
        break;
      }
      case 'attach': {
        const hit = this.view.raycastBlock(...this.ndc(e));
        const host = hit && !hit.ground ? this.hostAt(hit.x, hit.y, hit.z) : undefined;
        if (!hit || !host) {
          this.setStatus(`Click a house or tower to attach a ${FEATURE_INFO[this.featureKind].label.toLowerCase()}`);
          return;
        }
        const f = this.featureFor(host, hit);
        this.addFeature(host, this.featureKind, { side: f.side, at: f.at, level: f.level, height: f.height });
        break;
      }
      case 'house':
      case 'tower':
      case 'garden':
      case 'tree': {
        const tpl = this.templates[this.tool];
        const cell = this.groundCell(e, tpl.baseY);
        if (!cell) return;
        const s = JSON.parse(JSON.stringify(tpl)) as Shape;
        s.id = newId();
        s.seed = Math.floor(Math.random() * 1e6);
        s.paletteId = this.activePaletteId;
        if (s.kind === 'house') [s.x0, s.z0, s.x1, s.z1] = [cell[0], cell[1], cell[0], cell[1]];
        if (s.kind === 'tower' || s.kind === 'garden') [s.cx, s.cz] = cell;
        if (s.kind === 'tree') {
          [s.x, s.z] = cell;
          s.height = clamp(s.height + Math.floor(Math.random() * 3) - 1, 3, 32);
        }
        this.scene.shapes.push(s);
        this.select(s.id);
        this.drag = { kind: 'create', shapeId: s.id, start: cell, moved: false };
        this.invalidate();
        break;
      }
      case 'wall':
      case 'path': {
        const tpl = this.templates[this.tool];
        const cell = this.groundCell(e, tpl.baseY);
        if (!cell) return;
        const drawing = this.shape(this.drawingId) as Extract<Shape, { points: Pt[] }> | undefined;
        if (!drawing) {
          const s = JSON.parse(JSON.stringify(tpl)) as Extract<Shape, { points: Pt[] }>;
          s.id = newId();
          s.seed = Math.floor(Math.random() * 1e6);
          s.paletteId = this.activePaletteId;
          s.points = [cell, [...cell] as Pt];
          this.scene.shapes.push(s);
          this.drawingId = s.id;
          this.select(s.id);
        } else {
          const pts = drawing.points;
          const fixed = pts[pts.length - 2];
          const p = this.snapPoint(cell, fixed, e.shiftKey);
          if (fixed && fixed[0] === p[0] && fixed[1] === p[1]) {
            this.finishDrawing();
            return;
          }
          pts[pts.length - 1] = p;
          pts.push([...p] as Pt);
        }
        this.invalidate();
        break;
      }
      case 'block':
      case 'erase': {
        const hit = this.view.raycastBlock(...this.ndc(e));
        if (!hit) return;
        if (this.tool === 'block' && e.altKey) {
          if (!hit.ground) {
            const st = this.world.get(hit.x, hit.y, hit.z);
            if (st) this.setBlockState(st);
          }
          return;
        }
        if (this.tool === 'erase' || e.shiftKey) {
          this.drag = { kind: 'erase' };
          this.eraseAt(hit.x, hit.y, hit.z, hit.ground);
          return;
        }
        this.placeAt(hit);
        this.commit();
        break;
      }
    }
  }

  private snapPoint(p: Pt, from: Pt | undefined, snap: boolean): Pt {
    if (!snap || !from) return p;
    const dx = p[0] - from[0];
    const dz = p[1] - from[1];
    const ang = Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const len = Math.hypot(dx, dz);
    const diag = Math.abs(Math.cos(ang)) > 0.1 && Math.abs(Math.sin(ang)) > 0.1;
    const l = diag ? Math.round(len / Math.SQRT2) : Math.round(len);
    return [from[0] + Math.round(Math.cos(ang)) * l, from[1] + Math.round(Math.sin(ang)) * l];
  }

  private pointerMove(e: PointerEvent): void {
    this.lastPointer = e;
    const d = this.drag;
    if (d?.kind === 'group') {
      const cell = this.groundCell(e, this.groupBaseY());
      if (!cell) return;
      this.translateSelected(cell[0] - d.at![0], cell[1] - d.at![1]);
      d.at = cell;
      return;
    }
    if (d?.kind === 'handle') {
      const s = this.shape(d.shapeId!);
      if (!s) return;
      const cell = this.groundCell(e, s.baseY);
      if (!cell) return;
      moveHandle(s, d.handleId!, cell[0], cell[1]);
      this.invalidate();
      return;
    }
    if (d?.kind === 'create') {
      const s = this.shape(d.shapeId!);
      if (!s) return;
      const cell = this.groundCell(e, s.baseY);
      if (!cell) return;
      if (cell[0] !== d.start![0] || cell[1] !== d.start![1]) d.moved = true;
      if (s.kind === 'house') [s.x1, s.z1] = cell;
      if ((s.kind === 'tower' || s.kind === 'garden') && d.moved) s.radius = radiusFor(s.kind, Math.hypot(cell[0] - s.cx, cell[1] - s.cz));
      if (s.kind === 'tree') [s.x, s.z] = cell;
      this.invalidate();
      return;
    }
    if (d?.kind === 'erase') {
      const hit = this.view.raycastBlock(...this.ndc(e));
      if (hit && !hit.ground) this.eraseAt(hit.x, hit.y, hit.z, false);
      return;
    }
    if (this.drawingId) {
      const s = this.shape(this.drawingId) as Extract<Shape, { points: Pt[] }> | undefined;
      const cell = s && this.groundCell(e, s.baseY);
      if (s && cell) {
        const pts = s.points;
        const p = this.snapPoint(cell, pts[pts.length - 2], e.shiftKey);
        const last = pts[pts.length - 1];
        if (last[0] !== p[0] || last[1] !== p[1]) {
          pts[pts.length - 1] = p;
          this.invalidate();
        }
      }
    }
    this.hoverHandle = (this.selected || this.group.size) && !this.drawingId ? this.view.pickHandle(e.clientX, e.clientY) : null;
    this.view.canvas.style.cursor = this.hoverHandle ? 'grab' : 'default';
  }

  private pointerUp(): void {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.kind === 'create') {
      const s = this.shape(d.shapeId!);
      if (s?.kind === 'house' && (Math.abs(s.x1 - s.x0) < 2 || Math.abs(s.z1 - s.z0) < 2)) {
        const [sx, sz] = d.start!;
        const tpl = this.templates.house as Extract<Shape, { kind: 'house' }>;
        const w = Math.max(4, Math.abs(tpl.x1 - tpl.x0));
        const dd = Math.max(4, Math.abs(tpl.z1 - tpl.z0));
        [s.x0, s.x1, s.z0, s.z1] = [sx - (w >> 1), sx - (w >> 1) + w, sz - (dd >> 1), sz - (dd >> 1) + dd];
      }
    }
    this.commit();
    // Parameters such as a tower radius may have changed through the drag: refresh panels.
    this.emit('selection');
  }

  finishDrawing(): void {
    const id = this.drawingId;
    if (!id) return;
    this.drawingId = null;
    const s = this.shape(id) as Extract<Shape, { points: Pt[] }> | undefined;
    if (s) {
      s.points.pop();
      // Drop consecutive duplicates.
      s.points = s.points.filter((p, i) => i === 0 || p[0] !== s.points[i - 1][0] || p[1] !== s.points[i - 1][1]);
      if (s.points.length < 2 && !(s.kind === 'path' && s.points.length === 1)) {
        this.scene.shapes = this.scene.shapes.filter((x) => x.id !== id);
        this.select(null);
      }
    }
    this.commit();
    this.emit('selection');
  }

  get isDrawing(): boolean {
    return !!this.drawingId;
  }

  private eraseAt(x: number, y: number, z: number, ground: boolean): void {
    if (ground) return;
    const st = this.world.get(x, y, z);
    if (!st) return;
    this.eraseCell(x, y, z);
    if (isDoor(st)) {
      const other = st.includes('half=upper') ? y - 1 : y + 1;
      const os = this.world.get(x, other, z);
      if (os && isDoor(os)) this.eraseCell(x, other, z);
    }
    this.rebuild();
  }

  private eraseCell(x: number, y: number, z: number): void {
    const key = `${x},${y},${z}`;
    // A manual block with no shape block underneath: just drop the edit. Otherwise record air
    // so the shape's block stays hidden.
    if (this.scene.edits[key] && !this.shadowed.has(packKey(x, y, z))) delete this.scene.edits[key];
    else this.scene.edits[key] = 'minecraft:air';
  }

  private placeAt(hit: { x: number; y: number; z: number; normal: [number, number, number]; point: { y: number }; ground: boolean }): void {
    const [tx, ty, tz] = hit.ground ? [hit.x, 0, hit.z] : [hit.x + hit.normal[0], hit.y + hit.normal[1], hit.z + hit.normal[2]];
    let state = this.blockState;
    const props = this.bakery.properties(state);
    const n = hit.normal;
    if (props.axis) state = withProps(state, { axis: n[0] ? 'x' : n[1] ? 'y' : 'z' });
    const facing = this.view.facing();
    if (props.facing) {
      if (isStairs(state) || isDoor(state) || /_gate$|_trapdoor$/.test(blockName(state))) state = withProps(state, { facing });
      else if (props.facing.includes('up')) {
        const dir: Dir = n[1] > 0 ? 'up' : n[1] < 0 ? 'down' : n[0] > 0 ? 'east' : n[0] < 0 ? 'west' : n[2] > 0 ? 'south' : 'north';
        state = withProps(state, { facing: dir });
      } else state = withProps(state, { facing: OPPOSITE[facing] });
    }
    const upperHalf = n[1] < 0 || (n[1] === 0 && hit.point.y - Math.floor(hit.point.y) > 0.5);
    if (isStairs(state)) state = withProps(state, { half: upperHalf ? 'top' : 'bottom' });
    if (isSlab(state)) state = withProps(state, { type: upperHalf ? 'top' : 'bottom' });
    if (isDoor(state)) {
      this.scene.edits[`${tx},${ty},${tz}`] = withProps(state, { half: 'lower' });
      this.scene.edits[`${tx},${ty + 1},${tz}`] = withProps(state, { half: 'upper' });
    } else {
      this.scene.edits[`${tx},${ty},${tz}`] = state;
    }
  }

  setBlockState(state: string): void {
    this.blockState = state;
    this.emit('block');
  }

  /** Walk around the build in first person (Minecraft controls). */
  walk(): void {
    this.interior.exit();
    this.pointerUp();
    this.lastPointer = null;
    this.view.setCursor(null);
    this.view.walk.toggle();
  }

  private keyDown(e: KeyboardEvent): void {
    if (this.view.walk.active) return;
    const target = e.target as HTMLElement;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
    if (document.querySelector('.modal-backdrop')) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z') {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && k === 'y') {
      e.preventDefault();
      this.redo();
      return;
    }
    // Duplicating or selecting everything makes no sense inside a building.
    if ((e.ctrlKey || e.metaKey) && (k === 'd' || k === 'a') && this.interior.active) {
      e.preventDefault();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && k === 'd') {
      e.preventDefault();
      this.duplicateSelected();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && k === 'a') {
      e.preventDefault();
      this.selectAll();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === 'm') {
      this.walk();
      return;
    }
    if (this.interior.active) {
      if (this.interior.keyDown(e)) return;
      if (['w', 'a', 's', 'd', 'q', 'e'].includes(k)) this.view.keys.add(k);
      return;
    }
    if (k === 'i' && (this.selected?.kind === 'house' || this.selected?.kind === 'tower')) {
      this.interior.enter(this.selected.id);
      return;
    }
    if (['w', 'a', 's', 'd', 'q', 'e'].includes(k)) {
      this.view.keys.add(k);
      return;
    }
    // Shift+1–7 picks the feature for the Attach tool.
    const digit = /^Digit([1-9])$/.exec(e.code);
    if (e.shiftKey && digit) {
      const fk = FEATURE_KINDS[Number(digit[1]) - 1];
      if (fk) this.setFeatureKind(fk.id);
      return;
    }
    const tool = TOOLS.find((t) => t.key === e.key || t.letter.toLowerCase() === k);
    if (tool) {
      // Pressing the Attach key again cycles through the features.
      if (tool.id === 'attach' && this.tool === 'attach') this.cycleFeatureKind(e.shiftKey ? -1 : 1);
      else this.setTool(tool.id);
      return;
    }
    if (k === '[' || k === ']') {
      this.cycleFeatureKind(k === ']' ? 1 : -1);
      return;
    }
    if (k === 'r' && this.selectedIds.length) {
      if (e.shiftKey) this.shuffleSelected();
      else this.reroll();
      return;
    }
    if (k === 'escape') {
      if (this.drawingId) this.finishDrawing();
      else if (this.selectedFeatureId) this.selectFeature(null);
      else this.select(null);
    } else if ((k === 'delete' || k === 'backspace') && this.group.size) {
      this.deleteSelected();
    } else if (k === 'enter') this.finishDrawing();
    else if ((k === 'delete' || k === 'backspace') && this.selectedId) {
      const host = this.selected as FeatureHost;
      if (this.selectedFeatureId && host.features?.some((f) => f.id === this.selectedFeatureId)) this.removeFeature(host, this.selectedFeatureId);
      else this.deleteShape(this.selectedId);
    }
    else if (k === 'f') this.view.frameBounds(this.selectedIds.length ? this.boundsOf(this.selectedIds) : this.world.bounds());
    else if (k === 'g') {
      this.settings.grid = !this.settings.grid;
      this.view.setGridVisible(this.settings.grid);
      this.saveSettings();
    }
  }

  // ---- overlays -------------------------------------------------------------------------------

  private overlayKey = '';
  private previewKey = '';

  /** Outline of the feature the Attach tool would place, or of the selected feature. */
  private updatePreview(e: PointerEvent | null): void {
    let host: FeatureHost | undefined;
    let f: Feature | undefined;
    let hovering = false;
    if (this.tool === 'attach' && e && !this.drag) {
      const hit = this.view.raycastBlock(...this.ndc(e));
      host = hit && !hit.ground ? this.hostAt(hit.x, hit.y, hit.z) : undefined;
      if (host && hit) {
        f = this.featureFor(host, hit);
        hovering = true;
      }
    }
    if (!f && this.selectedFeatureId) {
      host = this.selected as FeatureHost | undefined;
      f = host?.features?.find((x) => x.id === this.selectedFeatureId);
    }
    const key = host && f ? JSON.stringify([host, f, hovering]) : '';
    if (key === this.previewKey) return;
    this.previewKey = key;
    if (!host || !f) return this.view.setPreviewBounds(null);
    const pal = this.palette(host.paletteId) ?? this.palettes[0];
    const b = pal ? featureBounds(host, f, pal) : null;
    // Nothing can be built there (a dormer on a flat roof…): outline the building in red.
    if (!b) return this.view.setPreviewBounds(hovering ? this.shapeBounds(host.id) : null, 0xff6b6b);
    this.view.setPreviewBounds(b, hovering ? 0x9ff0a0 : 0x7cf0c0);
  }

  private updateOverlays(): void {
    if (this.interior.active) {
      if (this.overlayKey !== 'interior') {
        this.overlayKey = 'interior';
        this.previewKey = '';
        this.view.setHandles([], 0, null);
        this.view.setSelectionBounds(null);
        this.view.setPreviewBounds(null);
        this.view.setGuide([], 0);
      }
      return;
    }
    this.updatePreview(this.lastPointer);
    const sel = this.selected;
    let handles = sel && !this.drawingId ? getHandles(sel) : [];
    let handleY = sel ? sel.baseY : 0;
    if (this.group.size) {
      handles = [this.groupHandle()];
      handleY = this.groupBaseY();
    }
    const dragging = this.drag?.kind === 'group' ? 'group' : this.drag?.handleId;
    const key = JSON.stringify([handles, handleY, this.hoverHandle, dragging, [...this.group], this.world.size]);
    if (key !== this.overlayKey) {
      this.overlayKey = key;
      this.view.setHandles(handles, handleY, dragging ?? this.hoverHandle);
      this.view.setSelectionBounds(this.selectedIds.length ? this.boundsOf(this.selectedIds) : null);
      const drawing = this.shape(this.drawingId) as Extract<Shape, { points: Pt[] }> | undefined;
      this.view.setGuide(drawing ? drawing.points : [], drawing ? drawing.baseY - 1 : 0);
    }
    // Hover cursor.
    const e = this.lastPointer;
    if (!e || this.drag?.kind === 'handle' || this.hoverHandle) {
      this.view.setCursor(null);
      return;
    }
    if (this.tool === 'attach') return this.view.setCursor(null);
    if (this.tool === 'block' || this.tool === 'erase' || this.tool === 'select') {
      const hit = this.view.raycastBlock(...this.ndc(e));
      if (!hit) return this.view.setCursor(null);
      const erase = this.tool === 'erase' || (this.tool === 'block' && e.shiftKey);
      if (this.tool === 'select' || erase) {
        if (hit.ground) return this.view.setCursor(null);
        return this.view.setCursor([hit.x, hit.y, hit.z], erase ? 0xff6b6b : 0xffffff);
      }
      const pos: [number, number, number] = hit.ground ? [hit.x, 0, hit.z] : [hit.x + hit.normal[0], hit.y + hit.normal[1], hit.z + hit.normal[2]];
      return this.view.setCursor(pos, 0x9ff0a0);
    }
    const tpl = this.templates[this.tool as ShapeKind];
    const cell = tpl && this.groundCell(e, tpl.baseY);
    this.view.setCursor(cell ? [cell[0], tpl.baseY - 1, cell[1]] : null, 0xffffff);
  }

  /** The group's move handle: at the middle of the selected shapes' blocks, on the ground. */
  private groupHandle(): Handle {
    const b = this.boundsOf([...this.group]);
    const x = b ? Math.round((b.min[0] + b.max[0]) / 2) : 0;
    const z = b ? Math.round((b.min[2] + b.max[2]) / 2) : 0;
    return { id: 'group', x, z, kind: 'move' };
  }

  private groupBaseY(): number {
    let y = Infinity;
    for (const id of this.group) y = Math.min(y, this.shape(id)?.baseY ?? Infinity);
    return Number.isFinite(y) ? y : 0;
  }

  /** World block count and size for the status bar. */
  stats(): { blocks: number; size: [number, number, number] | null } {
    const b = this.world.bounds();
    return { blocks: this.world.size, size: b ? [b.max[0] - b.min[0] + 1, b.max[1] - b.min[1] + 1, b.max[2] - b.min[2] + 1] : null };
  }
}

