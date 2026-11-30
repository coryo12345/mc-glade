import type { App } from '../app';
import { blockName, isDoor, parseState } from '../core/blockstate';
import { clonePalette, normalizePalette, PRESET_PALETTES, ROLE_INFO, ROLE_MODES, ROLES, type RoleMode } from '../core/palette';
import { newId } from '../gen/shapes';
import { fetchInstallInfo, type InstallInfo, loadFromFiles, loadFromInstall } from '../mc/loader';
import { clearDeletedPresets, downloadBlob, markPresetDeleted, pickFiles } from '../storage';
import { clear, h, ICONS, svgIcon } from './dom';
import { blockIcon } from './icons';
import { blockPicker, modal, paletteSwatches, prettyName, toast } from './widgets';

// ---- Minecraft assets ------------------------------------------------------------------------

export async function loadMinecraft(app: App, dir: string, version: string, packs: string[]): Promise<boolean> {
  try {
    const bakery = await loadFromInstall(dir, version, packs, (m, f) => app.setStatus(m, f ?? null));
    app.setBakery(bakery);
    app.setStatus(`Loaded Minecraft ${bakery.raw?.version?.id ?? version}${packs.length ? ` + ${packs.length} pack(s)` : ''}`);
    return true;
  } catch (e) {
    app.setStatus('');
    toast(String((e as Error).message || e), 'error');
    return false;
  }
}

export function assetsDialog(app: App): void {
  const s = app.settings;
  const dirInput = h('input', { type: 'text', value: s.mcDir, placeholder: 'Path to .minecraft', class: 'grow' });
  const versionSel = h('select', { class: 'grow' });
  const packsBox = h('div', { class: 'pack-list' });
  const info = h('div', { class: 'muted small' });
  const autoLoad = h('input', { type: 'checkbox', checked: s.autoLoad });
  let install: InstallInfo | null = null;

  const refresh = async () => {
    info.textContent = 'Looking for Minecraft…';
    install = await fetchInstallInfo(dirInput.value.trim() || undefined);
    clear(versionSel);
    clear(packsBox);
    if (!install) {
      info.textContent = 'The local MC Glade server is not reachable. Run `npm run dev` or `npm start`, or pick files manually below.';
      return;
    }
    if (!dirInput.value.trim()) dirInput.value = install.dir;
    if (!install.exists) {
      info.textContent = `No Minecraft folder at ${install.dir}`;
      return;
    }
    if (install.versions.length === 0) {
      info.textContent = 'No installed versions with a client jar were found. Launch the version once in the Minecraft launcher.';
      return;
    }
    info.textContent = `${install.versions.length} versions, ${install.resourcePacks.length} resource packs found.`;
    for (const v of install.versions) {
      const label = v.inheritsFrom ? `${v.id} (uses ${v.jarVersion})` : `${v.id}${v.type !== 'release' ? ` — ${v.type}` : ''}`;
      versionSel.appendChild(h('option', { value: v.id, selected: v.id === s.version }, label));
    }
    if (!install.versions.some((v) => v.id === s.version)) {
      const rel = install.versions.find((v) => v.type === 'release' && !v.inheritsFrom);
      if (rel) versionSel.value = rel.id;
    }
    for (const p of install.resourcePacks) {
      packsBox.appendChild(h('label', { class: 'check' }, h('input', { type: 'checkbox', value: p, checked: s.packs.includes(p) }), p));
    }
    if (install.resourcePacks.length === 0) packsBox.appendChild(h('div', { class: 'muted small' }, 'No resource pack zips found.'));
  };

  const load = async () => {
    if (!install || !versionSel.value) return;
    s.mcDir = dirInput.value.trim();
    s.version = versionSel.value;
    s.packs = [...packsBox.querySelectorAll<HTMLInputElement>('input:checked')].map((i) => i.value);
    s.autoLoad = autoLoad.checked;
    app.saveSettings();
    dlg.close();
    await loadMinecraft(app, s.mcDir, s.version, s.packs);
  };

  const fromFiles = async () => {
    const files = await pickFiles('.jar,.zip', true);
    if (!files.length) return;
    dlg.close();
    try {
      const bakery = await loadFromFiles(files, (m, f) => app.setStatus(m, f ?? null));
      app.setBakery(bakery);
      app.setStatus(`Loaded ${files.map((f) => f.name).join(', ')}`);
    } catch (e) {
      app.setStatus('');
      toast(String((e as Error).message || e), 'error');
    }
  };

  const body = h(
    'div',
    { class: 'stack' },
    h('p', { class: 'muted' }, 'MC Glade reads block models and textures straight from your Minecraft install. Nothing is uploaded anywhere.'),
    h('label', { class: 'field col' }, h('span', null, 'Minecraft folder'), h('div', { class: 'row' }, dirInput, h('button', { onclick: refresh }, 'Scan'))),
    info,
    h('label', { class: 'field col' }, h('span', null, 'Version'), versionSel),
    h('div', { class: 'field col' }, h('span', null, 'Resource packs (applied on top, in this order)'), packsBox),
    h('label', { class: 'check' }, autoLoad, 'Load automatically on startup'),
    h('div', { class: 'row end' }, h('button', { class: 'ghost', onclick: fromFiles }, 'Pick .jar / .zip files…'), h('button', { class: 'primary', onclick: load }, 'Load')),
  );
  const dlg = modal('Minecraft assets', body);
  void refresh();
}

// ---- Palette editor --------------------------------------------------------------------------

export function paletteDialog(app: App, focusId?: string): void {
  let current = app.palette(focusId ?? '') ?? app.palette(app.activePaletteId) ?? app.palettes[0];
  const list = h('div', { class: 'palette-list' });
  const editor = h('div', { class: 'palette-editor' });
  let saveTimer = 0;
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => app.savePalettes(), 150);
  };

  const renderList = () => {
    clear(list);
    for (const p of app.palettes) {
      list.appendChild(
        h(
          'button',
          { class: `palette-item${p.id === current.id ? ' active' : ''}`, onclick: () => ((current = p), renderList(), renderEditor()) },
          paletteSwatches(app.bakery, p),
          h('span', null, p.name),
        ),
      );
    }
  };

  const renderEditor = () => {
    clear(editor);
    const p = current;
    const name = h('input', { type: 'text', value: p.name, class: 'title-input', oninput: () => ((p.name = name.value), save(), renderListSoon()) });
    editor.appendChild(h('div', { class: 'row' }, name));
    for (const role of ROLES) {
      const chips = h('div', { class: 'chips' });
      const pickerHost = h('div');
      const renderChips = () => {
        clear(chips);
        p.roles[role].forEach((entry, i) => {
          const missing = app.bakery.hasAssets && !app.bakery.has(entry.block);
          const ordered = p.modes?.[role] === 'gradient';
          const weight = h('input', {
            type: 'number',
            min: 0,
            step: 1,
            value: String(entry.weight),
            class: 'weight',
            title: 'Weight',
            onchange: () => ((entry.weight = Math.max(0, Number(weight.value) || 0)), save()),
          });
          chips.appendChild(
            h(
              'span',
              { class: `chip${missing ? ' missing' : ''}`, title: missing ? `${entry.block} does not exist in the loaded Minecraft version` : entry.block },
              h('img', { src: blockIcon(app.bakery, entry.block), alt: '' }),
              ordered ? h('span', { class: 'chip-order', title: 'Position in the gradient (1 = bottom)' }, String(i + 1)) : null,
              h('span', { class: 'chip-label' }, prettyName(entry.block)),
              weight,
              ordered && i > 0
                ? h('button', {
                    class: 'chip-x',
                    title: 'Move down the gradient (toward the bottom)',
                    onclick: () => {
                      const list = p.roles[role];
                      [list[i - 1], list[i]] = [list[i], list[i - 1]];
                      save();
                      renderChips();
                    },
                  }, '‹')
                : null,
              h('button', { class: 'chip-x', title: 'Remove', onclick: () => (p.roles[role].splice(i, 1), save(), renderChips()) }, '×'),
            ),
          );
        });
        chips.appendChild(
          h(
            'button',
            {
              class: 'chip add',
              onclick: () => {
                if (pickerHost.firstChild) return void clear(pickerHost);
                pickerHost.appendChild(
                  blockPicker(
                    app.bakery,
                    (n) => {
                      p.roles[role].push({ block: n, weight: 1 });
                      save();
                      renderChips();
                    },
                    { autofocus: true, limit: 120 },
                  ),
                );
              },
            },
            '+ Add block',
          ),
        );
      };
      renderChips();
      const mode = h(
        'select',
        {
          class: 'role-mode',
          title: 'How the blocks are mixed',
          onchange: () => {
            p.modes ??= {};
            const m = mode.value as RoleMode;
            if (m === 'random') delete p.modes[role];
            else p.modes[role] = m;
            save();
            renderChips();
          },
        },
        ROLE_MODES.map((m) => h('option', { value: m.id, title: m.hint, selected: (p.modes?.[role] ?? 'random') === m.id }, m.label)),
      );
      editor.appendChild(
        h(
          'div',
          { class: 'role' },
          h('div', { class: 'role-head' }, h('b', null, ROLE_INFO[role].label), h('span', { class: 'muted small' }, ROLE_INFO[role].hint), mode),
          chips,
          pickerHost,
        ),
      );
    }
  };
  let listTimer = 0;
  const renderListSoon = () => {
    clearTimeout(listTimer);
    listTimer = window.setTimeout(renderList, 300);
  };

  const actions = h(
    'div',
    { class: 'palette-actions' },
    h('button', {
      onclick: () => {
        const p = clonePalette(current, { id: newId('p'), name: `${current.name} copy` });
        app.palettes.push(p);
        current = p;
        app.savePalettes();
        renderList();
        renderEditor();
      },
    }, 'Duplicate'),
    h('button', {
      onclick: () => {
        if (app.palettes.length <= 1) return toast('Keep at least one palette.');
        if (!confirm(`Delete palette "${current.name}"? Shapes using it fall back to the first palette.`)) return;
        app.palettes = app.palettes.filter((p) => p !== current);
        markPresetDeleted(current.id);
        current = app.palettes[0];
        if (!app.palette(app.activePaletteId)) app.activePaletteId = current.id;
        app.savePalettes();
        renderList();
        renderEditor();
      },
    }, 'Delete'),
    h('button', { onclick: () => downloadBlob(JSON.stringify(current, null, 2), `${current.name.replace(/[^\w-]+/g, '_')}.palette.json`, 'application/json') }, 'Export'),
    h('button', {
      onclick: async () => {
        const files = await pickFiles('.json', true);
        for (const f of files) {
          try {
            const raw = JSON.parse(await f.text());
            for (const item of Array.isArray(raw) ? raw : [raw]) {
              const p = normalizePalette({ ...item, id: newId('p'), name: item.name ?? f.name });
              app.palettes.push(p);
              current = p;
            }
          } catch {
            toast(`Could not read ${f.name}`, 'error');
          }
        }
        app.savePalettes();
        renderList();
        renderEditor();
      },
    }, 'Import'),
    h('button', {
      onclick: () => {
        clearDeletedPresets();
        // Built-in presets first, in their usual order, then your own palettes.
        const own = app.palettes.filter((p) => !PRESET_PALETTES.some((q) => q.id === p.id));
        app.palettes = [...PRESET_PALETTES.map((p) => clonePalette(p)), ...own];
        current = app.palette(current.id) ?? app.palettes[0];
        app.savePalettes();
        renderList();
        renderEditor();
      },
      title: 'Bring back every built-in palette, with its original contents (your own palettes are kept)',
    }, 'Reset presets'),
  );

  renderList();
  renderEditor();
  modal('Block palettes', h('div', { class: 'palette-dialog' }, h('div', { class: 'palette-side' }, list, actions), editor), { wide: true, onClose: () => app.savePalettes() });
}

// ---- Export ----------------------------------------------------------------------------------

export function materialList(app: App): [string, number][] {
  const counts = new Map<string, number>();
  app.world.forEach((_x, _y, _z, state) => {
    if (isDoor(state) && parseState(state).props.half === 'upper') return;
    const n = blockName(state);
    const mult = parseState(state).props.type === 'double' ? 2 : 1;
    counts.set(n, (counts.get(n) ?? 0) + mult);
  });
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

export function exportDialog(app: App): void {
  const stats = app.stats();
  if (!stats.size) return toast('Nothing to export yet — build something first!');
  const name = h('input', { type: 'text', value: app.scene.name || 'My build', class: 'grow' });
  const author = h('input', { type: 'text', value: app.settings.author, placeholder: 'Your name', class: 'grow' });
  const fmt = h('select', null, h('option', { value: 'litematic' }, 'Litematica (.litematic)'), h('option', { value: 'schem' }, 'WorldEdit / Sponge (.schem)'));
  const mats = materialList(app);
  const stacks = (n: number) => (n >= 64 ? `${Math.floor(n / 64)}×64${n % 64 ? ` + ${n % 64}` : ''}` : String(n));
  const missing = app.bakery.hasAssets ? mats.filter(([n]) => !app.bakery.has(n)).map(([n]) => n) : [];
  const download = () => {
    if (app.scene.name !== name.value) {
      app.scene.name = name.value;
      app.commit();
    }
    app.settings.author = author.value;
    app.saveSettings();
    const f = fmt.value as 'litematic' | 'schem';
    const bytes = app.exportBytes(f, name.value || 'Build', author.value);
    downloadBlob(bytes as BlobPart, `${(name.value || 'build').replace(/[^\w-]+/g, '_')}.${f}`);
    toast('Schematic downloaded');
  };
  const copyList = () => {
    void navigator.clipboard.writeText(mats.map(([n, c]) => `${c}\t${prettyName(n)}`).join('\n'));
    toast('Material list copied');
  };
  const body = h(
    'div',
    { class: 'stack' },
    h('label', { class: 'field col' }, h('span', null, 'Name'), name),
    h('label', { class: 'field col' }, h('span', null, 'Author'), author),
    h('label', { class: 'field col' }, h('span', null, 'Format'), fmt),
    h('div', { class: 'muted small' }, `${stats.size.join(' × ')} blocks · ${stats.blocks.toLocaleString()} blocks placed · data version ${app.dataVersion}${app.bakery.hasAssets ? '' : ' (load Minecraft assets to match your version)'}`),
    missing.length ? h('div', { class: 'warn small' }, `Not in the loaded version: ${missing.map(prettyName).join(', ')}`) : null,
    h('div', { class: 'row end' }, h('button', { class: 'primary', onclick: download }, svgIcon(ICONS.export, 16), 'Download')),
    h('div', { class: 'row between' }, h('b', null, 'Materials'), h('button', { class: 'ghost small', onclick: copyList }, 'Copy list')),
    h(
      'div',
      { class: 'materials' },
      mats.map(([n, c]) => h('div', { class: 'mat' }, h('img', { src: blockIcon(app.bakery, n), alt: '' }), h('span', { class: 'grow' }, prettyName(n)), h('span', { class: 'muted' }, stacks(c)))),
    ),
  );
  modal('Export schematic', body);
}

export function helpDialog(): void {
  const rows: [string, string][] = [
    ['Right-drag', 'Orbit camera'],
    ['Middle-drag', 'Pan'],
    ['Wheel', 'Zoom'],
    ['W A S D', 'Move camera'],
    ['Q / E', 'Rotate camera'],
    ['F', 'Frame selection / everything'],
    ['1 – 0', 'Tools (also V H T L P O N C B X)'],
    ['C (again) · [ ]', 'Switch the feature to attach'],
    ['Shift+1 – 7', 'Porch, balcony, bay, dormer, lean-to, turret, gallery'],
    ['R / Shift+R', 'Reroll / shuffle the selected building'],
    ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
    ['Ctrl/Cmd+A', 'Select everything'],
    ['Shift+click', 'Add to / remove from the selection'],
    ['Ctrl+D', 'Duplicate selection'],
    ['Delete', 'Delete selection (or the selected feature)'],
    ['Enter / Esc', 'Finish wall or path'],
    ['Shift', 'Snap wall/path to 45° · erase in Block tool'],
    ['Alt+click', 'Pick block (Block tool)'],
    ['G', 'Toggle grid'],
    ['M', 'Walk mode: WASD, Space jump (twice to fly), Shift sneak, W twice or R to sprint, right-click doors, Esc to pause'],
    ['I', 'Interior of the selected house or tower: Tab switches dollhouse / floor plan, PgUp/PgDn floors, 1–8 tools, Esc done'],
  ];
  modal(
    'Controls',
    h(
      'div',
      { class: 'stack' },
      h('table', { class: 'keys' }, rows.map(([k, v]) => h('tr', null, h('td', null, h('kbd', null, k)), h('td', null, v)))),
      h('p', { class: 'muted small' }, 'Shapes stay editable: select one to change its parameters or palette at any time. Block edits are applied on top of shapes.'),
    ),
  );
}

