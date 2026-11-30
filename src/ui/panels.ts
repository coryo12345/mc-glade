import { type App, TOOLS } from '../app';
import type { Density } from '../gen/interior/plan';
import { INTERIOR_TOOLS } from '../interior-editor';
import { FEATURE_INFO, FEATURE_KINDS, type FeatureHost, featureProblem, SIDES } from '../gen/features';
import { KIND_LABEL, type ParamSpec, PARAMS, type Shape, type ShapeKind } from '../gen/shapes';
import { ROOM_TYPES } from '../gen/interior/plan';

const ROOM_COLORS: Record<string, string> = Object.fromEntries(ROOM_TYPES.map((r) => [r.id, r.color]));
const ROOM_LABELS: Record<string, string> = Object.fromEntries(ROOM_TYPES.map((r) => [r.id, r.label]));
import { downloadBlob, pickFiles, type ProjectFile, type Settings } from '../storage';
import { assetsDialog, exportDialog, helpDialog, paletteDialog } from './dialogs';
import { clear, h, ICONS, svgIcon } from './dom';
import { blockIcon } from './icons';
import { blockPicker, paletteDropdown, paramEditor, prettyName, stateEditor, toast } from './widgets';

export function mountUI(app: App, root: HTMLElement): void {
  root.append(topBar(app), toolBar(app), sideBar(app), envBar(app), statusBar(app));
}

function iconButton(icon: string, title: string, onclick: () => void, label?: string): HTMLButtonElement {
  return h('button', { class: label ? 'btn' : 'icon-btn', title, onclick }, svgIcon(ICONS[icon], 18), label ?? null);
}

function topBar(app: App): HTMLElement {
  const undo = iconButton('undo', 'Undo (Ctrl+Z)', () => app.undo());
  const redo = iconButton('redo', 'Redo (Ctrl+Y)', () => app.redo());
  const assets = h('button', { class: 'btn assets', onclick: () => assetsDialog(app) });
  const nameInput = h('input', {
    class: 'scene-name',
    value: app.scene.name,
    title: 'Build name',
    onchange: () => {
      app.scene.name = nameInput.value;
      app.commit();
    },
  });
  const sync = () => {
    undo.disabled = !app.canUndo;
    redo.disabled = !app.canRedo;
    if (document.activeElement !== nameInput) nameInput.value = app.scene.name;
    clear(assets).append(svgIcon(ICONS.cube, 16), app.bakery.hasAssets ? `Minecraft ${app.bakery.raw?.version?.id ?? '(custom)'}` : 'Load Minecraft assets');
    assets.classList.toggle('attention', !app.bakery.hasAssets);
  };
  app.on('scene', sync);
  app.on('assets', sync);
  sync();

  const save = () => {
    const file: ProjectFile = app.projectFile();
    downloadBlob(JSON.stringify(file), `${(app.scene.name || 'build').replace(/[^\w-]+/g, '_')}.mcglade.json`, 'application/json');
  };
  const open = async () => {
    const [f] = await pickFiles('.json');
    if (!f) return;
    try {
      const data = JSON.parse(await f.text()) as ProjectFile;
      if (data.format !== 'mc-glade' || !data.scene) throw new Error('Not an MC Glade project');
      app.loadProject(data);
      toast(`Opened ${f.name}`);
    } catch (e) {
      toast(String((e as Error).message || e), 'error');
    }
  };
  const newScene = () => {
    if (app.scene.shapes.length && !confirm('Start a new build? (You can undo this.)')) return;
    app.newScene();
  };

  return h(
    'header',
    { class: 'topbar panel' },
    h('div', { class: 'brand' }, h('span', { class: 'logo' }, '◆'), 'MC Glade'),
    nameInput,
    h('div', { class: 'group' }, iconButton('new', 'New build', newScene), iconButton('open', 'Open project', open), iconButton('save', 'Save project', save)),
    h('div', { class: 'group' }, undo, redo),
    h('div', { class: 'spacer' }),
    assets,
    iconButton('walk', 'Walk around your build in first person (M)', () => app.walk(), 'Walk'),
    iconButton('palette', 'Edit block palettes', () => paletteDialog(app), 'Palettes'),
    h('button', { class: 'btn primary', onclick: () => exportDialog(app) }, svgIcon(ICONS.export, 16), 'Export'),
    iconButton('help', 'Controls', helpDialog),
  );
}

function toolBar(app: App): HTMLElement {
  const buttons = TOOLS.map((t) =>
    h(
      'button',
      { class: 'tool', title: `${t.label} (${t.key} or ${t.letter})`, 'data-tool': t.id, onclick: () => app.setTool(t.id) },
      h('kbd', { class: 'tool-key' }, t.letter),
      svgIcon(ICONS[t.id], 22),
      h('span', null, t.label),
    ),
  );
  const sync = () => buttons.forEach((b) => b.classList.toggle('active', b.dataset.tool === app.tool));
  app.on('tool', sync);
  sync();
  return h('nav', { class: 'toolbar panel' }, buttons);
}

function paletteSelect(app: App, value: string, onChange: (id: string) => void): HTMLElement {
  let chosen = value;
  const host = h('div', { class: 'grow' });
  const render = () => {
    clear(host).append(
      paletteDropdown(app.bakery, app.palettes, chosen, (id) => {
        chosen = id;
        onChange(id);
        render();
      }),
    );
  };
  render();
  return h(
    'div',
    { class: 'field col' },
    h('span', null, 'Palette'),
    h('div', { class: 'row' }, host, h('button', { class: 'icon-btn', title: 'Edit palette', onclick: () => paletteDialog(app, chosen || undefined) }, svgIcon(ICONS.palette, 18))),
  );
}

function sideBar(app: App): HTMLElement {
  const context = h('div', { class: 'section' });
  const layers = h('div', { class: 'section layers' });
  let renderCurrentBlock: (() => void) | null = null;
  app.on('block', () => renderCurrentBlock?.());

  const renderContext = () => {
    clear(context);
    renderCurrentBlock = null;
    if (app.interior.active) {
      context.append(interiorPanel(app));
      return;
    }
    const sel = app.selected;
    if (app.tool === 'attach') context.append(attachPanel(app));
    if (app.group.size) {
      context.append(groupPanel(app));
      return;
    }
    if (sel) {
      const building = sel.kind === 'house' || sel.kind === 'tower';
      context.append(
        h('div', { class: 'section-head' }, h('h3', null, KIND_LABEL[sel.kind]), h('span', { class: 'muted small' }, 'selected')),
        paletteSelect(app, sel.paletteId, (id) => app.updateShapeParam(sel, 'paletteId', id)),
        shapeParams(app, sel),
        h(
          'div',
          { class: 'row actions' },
          h('button', { class: 'btn small', title: 'New random variation (R)', onclick: () => app.reroll() }, svgIcon(ICONS.dice, 16), 'Reroll'),
          building ? h('button', { class: 'btn small', title: 'Random roof, details and features (Shift+R)', onclick: () => app.shuffleSelected() }, svgIcon(ICONS.dice, 16), 'Shuffle') : null,
          h('button', { class: 'btn small', title: 'Duplicate (Ctrl+D)', onclick: () => app.duplicateSelected() }, svgIcon(ICONS.copy, 16), 'Copy'),
          h('button', { class: 'btn small danger', title: 'Delete (Del)', onclick: () => app.deleteShape(sel.id) }, svgIcon(ICONS.trash, 16), 'Delete'),
        ),
        building
          ? h(
              'button',
              { class: 'btn interior-btn', title: 'Look inside: rooms, doors, stairs and furniture (I)', onclick: () => app.interior.enter(sel.id) },
              svgIcon(ICONS.interior, 18),
              h('span', { class: 'grow' }, 'Interior'),
              h('span', { class: 'muted small' }, sel.interior?.enabled === false ? 'off' : 'rooms & furniture'),
            )
          : '',
        building ? featureList(app, sel) : '',
      );
      return;
    }
    if (app.tool === 'attach') return;
    if (app.tool === 'block') {
      const current = h('div', { class: 'current-block' });
      const renderCurrent = () => {
        clear(current).append(
          h('img', { src: blockIcon(app.bakery, app.blockState), alt: '' }),
          h('div', null, h('b', null, prettyName(app.blockState)), stateEditor(app.bakery, app.blockState, (s) => app.setBlockState(s))),
        );
      };
      renderCurrent();
      renderCurrentBlock = renderCurrent;
      context.append(
        h('div', { class: 'section-head' }, h('h3', null, 'Block')),
        current,
        blockPicker(app.bakery, (n) => app.setBlockState(app.bakery.defaultState(n)), { selected: app.blockState }),
      );
      return;
    }
    const kind = app.tool as ShapeKind;
    if (kind in PARAMS) {
      const tpl = app.templates[kind];
      context.append(
        h('div', { class: 'section-head' }, h('h3', null, `New ${KIND_LABEL[kind].toLowerCase()}`)),
        paletteSelect(app, app.activePaletteId, (id) => {
          app.activePaletteId = id;
          for (const t of Object.values(app.templates)) t.paletteId = id;
        }),
        shapeParams(app, tpl),
      );
      return;
    }
    context.append(
      h('div', { class: 'section-head' }, h('h3', null, app.tool === 'erase' ? 'Erase' : 'Select')),
      h('p', { class: 'muted' }, app.tool === 'erase' ? 'Click or drag across blocks to remove them.' : 'Click any building to select and edit it.'),
    );
  };

  const renderLayers = () => {
    clear(layers);
    const edits = Object.keys(app.scene.edits).length;
    layers.append(h('div', { class: 'section-head' }, h('h3', null, 'Scene'), h('span', { class: 'muted small' }, `${app.scene.shapes.length} shapes`)));
    const list = h('div', { class: 'layer-list' });
    [...app.scene.shapes].reverse().forEach((s) => {
      const pal = app.palette(s.paletteId);
      list.append(
        h(
          'div',
          {
            class: `layer${s.id === app.selectedId || app.group.has(s.id) ? ' active' : ''}`,
            title: 'Click to select, Shift/Ctrl+click to add to the selection',
            onclick: (e: MouseEvent) => (e.shiftKey || e.ctrlKey || e.metaKey ? app.toggleSelected(s.id) : app.select(s.id)),
          },
          svgIcon(ICONS[s.kind], 16),
          h('span', { class: 'grow' }, KIND_LABEL[s.kind], h('span', { class: 'muted small' }, ` · ${pal?.name ?? '?'}`)),
          h('button', { class: 'icon-btn tiny', title: 'Bring forward (drawn later, wins overlaps)', onclick: (e: Event) => (e.stopPropagation(), app.moveShapeOrder(s.id, 1)) }, svgIcon(ICONS.up, 14)),
          h('button', { class: 'icon-btn tiny', title: 'Send backward', onclick: (e: Event) => (e.stopPropagation(), app.moveShapeOrder(s.id, -1)) }, svgIcon(ICONS.down, 14)),
          h('button', { class: 'icon-btn tiny', title: 'Delete', onclick: (e: Event) => (e.stopPropagation(), app.deleteShape(s.id)) }, svgIcon(ICONS.close, 14)),
        ),
      );
    });
    if (!app.scene.shapes.length) list.append(h('p', { class: 'muted small' }, 'Pick the House tool and drag on the grass to start.'));
    layers.append(list);
    if (edits) layers.append(h('div', { class: 'row between small' }, h('span', { class: 'muted' }, `${edits} manual block edits`), h('button', { class: 'ghost small', onclick: () => app.clearEdits() }, 'Clear')));
  };

  let lastLayersKey = '';
  const maybeLayers = () => {
    const key = JSON.stringify([app.scene.shapes.map((s) => [s.id, s.kind, s.paletteId]), app.selectedId, [...app.group], Object.keys(app.scene.edits).length]);
    if (key === lastLayersKey) return;
    lastLayersKey = key;
    renderLayers();
  };

  app.on('selection', () => (renderContext(), maybeLayers()));
  app.on('interior', renderContext);
  // Floors and rooms change when the building is rebuilt.
  let interiorKey = '';
  app.on('scene', () => {
    if (!app.interior.active) return;
    const r = app.interior.resolved;
    const key = JSON.stringify(r?.floors.map((f) => [f.level.name, f.rooms.length, f.plan.mode, f.plan.bare, f.up.length]));
    if (key !== interiorKey) {
      interiorKey = key;
      renderContext();
    }
  });
  app.on('tool', renderContext);
  app.on('assets', () => (renderContext(), renderLayers()));
  app.on('palettes', () => (renderContext(), renderLayers()));
  app.on('scene', maybeLayers);
  renderContext();
  renderLayers();
  return h('aside', { class: 'sidebar panel' }, context, layers);
}

/** Inside a building: views, floors, tools and room actions. */
function interiorPanel(app: App): HTMLElement {
  const ed = app.interior;
  const s = ed.shape;
  const r = ed.resolved;
  if (!s || !r) return h('div');
  const plan = s.interior;
  const enabled = plan?.enabled !== false;
  const floors = r.floors;
  const cur = floors[ed.level];
  const seg = <T extends string>(items: { id: T; label: string; icon?: string; title: string }[], value: T, pick: (v: T) => void) =>
    h(
      'div',
      { class: 'segmented wide' },
      items.map((it) => h('button', { class: it.id === value ? 'active' : '', title: it.title, onclick: () => pick(it.id) }, it.icon ? svgIcon(ICONS[it.icon], 15) : null, it.label)),
    );
  const floorRows = [...floors].reverse().map((f) => {
    const i = f.level.index;
    const auto = f.plan.mode === 'auto';
    const rooms = f.rooms.filter((rm) => rm.cells.length >= 2);
    return h(
      'div',
      { class: `floor-row${i === ed.level ? ' active' : ''}`, onclick: () => ed.setLevel(i), title: 'Show this floor (PgUp / PgDn)' },
      h('span', { class: 'grow' }, h('b', null, f.level.name), h('span', { class: 'muted small' }, ` · ${rooms.length} room${rooms.length === 1 ? '' : 's'}${auto ? ' · auto' : ''}`)),
      h('button', { class: 'icon-btn tiny', title: 'Randomize this floor', onclick: (e: Event) => (e.stopPropagation(), ed.randomize(i)) }, svgIcon(ICONS.dice, 14)),
      h('button', { class: 'icon-btn tiny', title: 'Clear this floor (stairs stay)', onclick: (e: Event) => (e.stopPropagation(), ed.clear(i)) }, svgIcon(ICONS.erase, 14)),
    );
  });
  const tools = h(
    'div',
    { class: 'feature-kinds interior-tools' },
    INTERIOR_TOOLS.map((t) =>
      h(
        'button',
        { class: `feature-kind${t.id === ed.tool ? ' active' : ''}`, title: `${t.hint} (${t.key})`, onclick: () => ed.setTool(t.id) },
        svgIcon(ICONS[t.id === 'wall' ? 'wall' : t.id === 'erase' ? 'erase' : t.id], 20),
        h('span', null, t.label),
        h('kbd', { class: 'tool-key' }, t.key),
      ),
    ),
  );
  const hint = INTERIOR_TOOLS.find((t) => t.id === ed.tool)?.hint ?? '';
  const legend = cur
    ? h(
        'div',
        { class: 'room-legend' },
        cur.rooms
          .filter((rm) => rm.cells.length >= 2)
          .map((rm) => h('span', { class: 'room-chip', style: `--c:${roomColor(rm.type)}`, title: 'Click the room name in the view to change it' }, roomLabel(rm.type), h('span', { class: 'muted' }, ` ${rm.cells.length}`))),
      )
    : null;
  const bare = cur?.plan.bare;
  return h(
    'div',
    { class: 'interior-panel' },
    h(
      'div',
      { class: 'section-head' },
      h('h3', null, `Inside the ${s.kind}`),
      h('button', { class: 'btn small primary', title: 'Back to building (Esc)', onclick: () => ed.exit() }, 'Done'),
    ),
    seg(
      [
        { id: 'dollhouse', label: 'Dollhouse', icon: 'dollhouse', title: 'Cut-away view: roof and front walls off (Tab)' },
        { id: 'plan', label: 'Floor plan', icon: 'plan', title: 'One floor from straight above (Tab)' },
      ],
      ed.view,
      (v) => ed.setView(v),
    ),
    h('div', { class: 'floor-list' }, floorRows),
    h('button', { class: 'btn small walk-in', title: 'Walk around this floor in first person (M to come back)', onclick: () => ed.walkIn() }, svgIcon(ICONS.walk, 16), `Walk inside (${cur?.level.name.toLowerCase() ?? ''})`),
    !enabled
      ? h('p', { class: 'muted small' }, 'This building has no interior yet. Turn on "Furnished" below to fill it with rooms and furniture.')
      : null,
    tools,
    h('p', { class: 'muted small tool-hint' }, hint),
    legend,
    bare
      ? h(
          'div',
          { class: 'notice small' },
          'This floor is cleared: draw walls, then click a room name to choose what it is. ',
          h('button', { class: 'ghost small', onclick: () => ed.autoFurnish(ed.level) }, svgIcon(ICONS.sparkle, 14), 'Fill rooms automatically'),
        )
      : null,
    h(
      'div',
      { class: 'row actions' },
      h('button', { class: 'btn small', title: 'New rooms, doors and stairs for this floor', onclick: () => ed.randomize(ed.level) }, svgIcon(ICONS.dice, 16), 'Randomize floor'),
      h('button', { class: 'btn small', title: 'Same rooms, new furniture', onclick: () => ed.refurnish(ed.level) }, svgIcon(ICONS.sparkle, 16), 'Refurnish'),
      h('button', { class: 'btn small', title: 'Remove walls, doors and furniture from this floor (stairs stay)', onclick: () => ed.clear(ed.level) }, svgIcon(ICONS.erase, 16), 'Clear floor'),
    ),
    h(
      'div',
      { class: 'row actions' },
      h('button', { class: 'btn small', title: 'New layout for every floor', onclick: () => ed.randomize('all') }, svgIcon(ICONS.dice, 16), 'Randomize all'),
      h('button', { class: 'btn small', title: 'Empty every floor (stairs stay)', onclick: () => ed.clear('all') }, svgIcon(ICONS.erase, 16), 'Clear all'),
    ),
    h(
      'div',
      { class: 'field' },
      h('span', null, 'Furniture'),
      seg(
        [
          { id: 'sparse', label: 'Sparse', title: 'Just the essentials' },
          { id: 'cozy', label: 'Cozy', title: 'Lived in' },
          { id: 'packed', label: 'Packed', title: 'Every corner used' },
        ] as { id: Density; label: string; title: string }[],
        plan?.density ?? 'cozy',
        (d) => ed.setDensity(d),
      ),
    ),
    h(
      'label',
      { class: 'field toggle' },
      h('span', null, 'Furnished'),
      h('input', { type: 'checkbox', checked: enabled, onchange: (e: Event) => ed.setEnabled((e.target as HTMLInputElement).checked) }),
      h('span', { class: 'switch' }),
    ),
    h('p', { class: 'muted small' }, 'PgUp / PgDn: floors · Tab: switch view · 1–7: tools · right-drag to orbit · Esc: done'),
  );
}

function roomColor(t: string): string {
  return ROOM_COLORS[t] ?? '#999';
}

function roomLabel(t: string): string {
  return ROOM_LABELS[t] ?? t;
}

/** Several shapes selected: what they are, and actions that apply to all of them. */
function groupPanel(app: App): HTMLElement {
  const shapes = app.selectedIds.map((id) => app.shape(id)).filter((s): s is Shape => !!s);
  const counts = new Map<ShapeKind, number>();
  for (const s of shapes) counts.set(s.kind, (counts.get(s.kind) ?? 0) + 1);
  const summary = [...counts].map(([k, n]) => `${n} ${KIND_LABEL[k].toLowerCase()}${n > 1 ? 's' : ''}`).join(', ');
  const pals = new Set(shapes.map((s) => s.paletteId));
  const buildings = shapes.some((s) => s.kind === 'house' || s.kind === 'tower');
  return h(
    'div',
    null,
    h('div', { class: 'section-head' }, h('h3', null, `${shapes.length} selected`), h('span', { class: 'muted small' }, 'Esc to clear')),
    h('p', { class: 'muted small' }, summary + '. Drag the ◆ handle to move them together; Shift+click adds or removes shapes.'),
    paletteSelect(app, pals.size === 1 ? [...pals][0] : '', (id) => app.updateSelected('paletteId', id)),
    h(
      'div',
      { class: 'row actions' },
      h('button', { class: 'btn small', title: 'New random variation for each (R)', onclick: () => app.reroll() }, svgIcon(ICONS.dice, 16), 'Reroll'),
      buildings ? h('button', { class: 'btn small', title: 'Random style for each building (Shift+R)', onclick: () => app.shuffleSelected() }, svgIcon(ICONS.dice, 16), 'Shuffle') : null,
      h('button', { class: 'btn small', title: 'Duplicate all (Ctrl+D)', onclick: () => app.duplicateSelected() }, svgIcon(ICONS.copy, 16), 'Copy'),
      h('button', { class: 'btn small danger', title: 'Delete all (Del)', onclick: () => app.deleteSelected() }, svgIcon(ICONS.trash, 16), 'Delete'),
    ),
  );
}

/** Attach tool: which feature to place, and the size it starts with. */
function attachPanel(app: App): HTMLElement {
  const kind = app.featureKind;
  const tpl = app.featureTemplates[kind];
  return h(
    'div',
    { class: 'attach-panel' },
    h('div', { class: 'section-head' }, h('h3', null, 'Attach'), h('span', { class: 'muted small' }, 'C / [ ] to switch')),
    h(
      'div',
      { class: 'feature-kinds' },
      FEATURE_KINDS.map((k, i) =>
        h(
          'button',
          { class: `feature-kind${k.id === kind ? ' active' : ''}`, title: `${k.hint} (Shift+${i + 1}) · ${k.hosts.join(' / ')}`, onclick: () => app.setFeatureKind(k.id) },
          svgIcon(ICONS[k.id], 20),
          h('span', null, k.label),
          h('kbd', { class: 'tool-key' }, String(i + 1)),
        ),
      ),
    ),
    h('p', { class: 'muted small' }, `${FEATURE_INFO[kind].hint}. Click a ${FEATURE_INFO[kind].hosts.join(' or ')} to attach it.`),
    paramEditor(FEATURE_INFO[kind].params, tpl as unknown as Record<string, unknown>, (k, v) => app.updateFeatureParam(null, tpl, k, v)),
  );
}

const SIDE_SPEC: ParamSpec = { key: 'side', label: 'Wall', type: 'select', options: [...SIDES] };

/** Features attached to the selected building: edit, remove, or add more. */
function featureList(app: App, host: FeatureHost): HTMLElement {
  const list = h('div', { class: 'feature-list' });
  for (const f of host.features) {
    const info = FEATURE_INFO[f.kind];
    const active = f.id === app.selectedFeatureId;
    const problem = featureProblem(host, f.kind);
    list.append(
      h(
        'div',
        { class: `feature-item${active ? ' active' : ''}` },
        h(
          'div',
          { class: 'feature-head', onclick: () => app.selectFeature(active ? null : f.id) },
          svgIcon(ICONS[f.kind], 16),
          h('span', { class: 'grow' }, info.label, h('span', { class: 'muted small' }, problem ? ` · ${problem}` : ` · ${f.side}`)),
          h('button', { class: 'icon-btn tiny', title: 'Remove (Del)', onclick: (e: Event) => (e.stopPropagation(), app.removeFeature(host, f.id)) }, svgIcon(ICONS.close, 14)),
        ),
        active
          ? paramEditor(f.kind === 'gallery' ? [{ ...SIDE_SPEC, label: 'Door' }, ...info.params] : [SIDE_SPEC, ...info.params], f as unknown as Record<string, unknown>, (k, v, final) =>
              app.updateFeatureParam(host, f, k, v, final),
            )
          : null,
      ),
    );
  }
  // Bring a feature picked in the 3D view into sight in the (scrolling) side bar.
  requestAnimationFrame(() => list.querySelector('.feature-item.active')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  const addable = FEATURE_KINDS.filter((k) => k.hosts.includes(host.kind));
  return h(
    'div',
    { class: 'features' },
    h('div', { class: 'section-head' }, h('h3', null, 'Features'), h('span', { class: 'muted small' }, host.features.length ? 'drag the green handles to slide' : '')),
    list,
    h(
      'div',
      { class: 'feature-add' },
      addable.map((k) =>
        h(
          'button',
          { class: 'ghost small', title: featureProblem(host, k.id) ?? `Add a ${k.label.toLowerCase()}: ${k.hint}`, disabled: !!featureProblem(host, k.id), onclick: () => app.addFeature(host, k.id) },
          svgIcon(ICONS[k.id], 14),
          k.label,
        ),
      ),
    ),
  );
}

function shapeParams(app: App, target: Shape): HTMLElement {
  return paramEditor(PARAMS[target.kind], target as unknown as Record<string, unknown>, (k, v, final) => app.updateShapeParam(target, k, v, final));
}

const WEATHERS: { id: Settings['weather']; label: string }[] = [
  { id: 'clear', label: 'Clear' },
  { id: 'cloudy', label: 'Cloudy' },
  { id: 'rain', label: 'Rain' },
  { id: 'snow', label: 'Snow' },
  { id: 'fog', label: 'Fog' },
];

const ICON_FOR_WEATHER: Record<Settings['weather'], string> = { clear: 'sun', cloudy: 'cloud', rain: 'rain', snow: 'snow', fog: 'fog' };

const clock = (t: number) => {
  const h = Math.floor(t) % 24;
  const m = Math.floor((t - Math.floor(t)) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

/** Time of day, day cycle, weather and cloud toggles (visual only, never exported). */
function envBar(app: App): HTMLElement {
  const s = app.settings;
  const timeIcon = h('span', { class: 'env-icon' });
  const label = h('span', { class: 'env-time' });
  const slider = h('input', {
    type: 'range',
    min: 0,
    max: 24,
    step: 0.25,
    value: String(s.time),
    title: 'Time of day',
    oninput: () => app.setEnvironment({ time: Number(slider.value), dayCycle: false }),
  });
  const play = h('button', { class: 'icon-btn', onclick: () => app.setEnvironment({ dayCycle: !s.dayCycle }) });
  const presets = h(
    'div',
    { class: 'env-presets' },
    ([['Dawn', 6.6], ['Noon', 12], ['Dusk', 17.4], ['Night', 22.5]] as [string, number][]).map(([n, t]) =>
      h('button', { class: 'ghost small', title: `Set the time to ${clock(t)}`, onclick: () => app.setEnvironment({ time: t, dayCycle: false }) }, n),
    ),
  );
  const weather = h(
    'div',
    { class: 'segmented env-weather' },
    WEATHERS.map((w) =>
      h('button', { 'data-weather': w.id, title: w.label, onclick: () => app.setEnvironment({ weather: w.id }) }, svgIcon(ICONS[ICON_FOR_WEATHER[w.id]], 16)),
    ),
  );
  const clouds = h('button', { class: 'icon-btn', title: 'Show clouds', onclick: () => app.setEnvironment({ clouds: !s.clouds }) }, svgIcon(ICONS.cloud, 18));

  const sync = () => {
    const t = app.view.env.time;
    if (document.activeElement !== slider) slider.value = String(t);
    label.textContent = clock(t);
    clear(timeIcon).append(svgIcon(ICONS[t >= 6.2 && t < 18.3 ? 'sun' : 'moon'], 18));
    clear(play).append(svgIcon(ICONS[s.dayCycle ? 'pause' : 'play'], 16));
    play.title = s.dayCycle ? 'Stop the day cycle' : 'Play the day cycle';
    play.classList.toggle('active', s.dayCycle);
    clouds.classList.toggle('active', s.clouds);
    weather.querySelectorAll<HTMLElement>('button').forEach((b) => b.classList.toggle('active', b.dataset.weather === s.weather));
  };
  app.on('environment', sync);
  // Keep the clock moving while the day cycle plays.
  window.setInterval(() => {
    if (s.dayCycle) {
      s.time = app.view.env.time;
      sync();
    }
  }, 500);
  window.addEventListener('beforeunload', () => {
    if (s.dayCycle) {
      s.time = app.view.env.time;
      app.saveSettings();
    }
  });
  sync();
  return h('div', { class: 'envbar panel' }, timeIcon, slider, label, play, presets, h('span', { class: 'env-sep' }), weather, clouds);
}

function statusBar(app: App): HTMLElement {
  const hint = h('span', { class: 'hint' });
  const status = h('span', { class: 'status' });
  const bar = h('span', { class: 'progress' }, h('span'));
  const stats = h('span', { class: 'stats' });
  const sync = () => {
    hint.textContent = app.interior.active ? (INTERIOR_TOOLS.find((t) => t.id === app.interior.tool)?.hint ?? '') : (TOOLS.find((t) => t.id === app.tool)?.hint ?? '');
    status.textContent = app.status;
    bar.style.display = app.statusProgress === null ? 'none' : '';
    (bar.firstChild as HTMLElement).style.width = `${Math.round((app.statusProgress ?? 0) * 100)}%`;
    const s = app.stats();
    stats.textContent = s.size ? `${s.blocks.toLocaleString()} blocks · ${s.size.join('×')}` : 'Empty';
  };
  app.on('tool', sync);
  app.on('status', sync);
  app.on('scene', sync);
  app.on('interior', sync);
  sync();
  return h('footer', { class: 'statusbar panel' }, hint, h('span', { class: 'spacer' }), status, bar, stats);
}
