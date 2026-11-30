import { blockName, parseState, shortName, withProps } from '../core/blockstate';
import type { Palette, RoleKey } from '../core/palette';
import type { ParamSpec } from '../gen/shapes';
import type { BlockBakery } from '../mc/assets';
import { clear, h, ICONS, svgIcon } from './dom';
import { blockIcon } from './icons';

export function prettyName(state: string): string {
  return shortName(state).replace(/_/g, ' ');
}

/** Searchable grid of blocks. */
export function blockPicker(bakery: BlockBakery, onPick: (name: string) => void, opts: { selected?: string; autofocus?: boolean; limit?: number } = {}): HTMLElement {
  const all = bakery.blockNames();
  const grid = h('div', { class: 'block-grid' });
  const count = h('div', { class: 'muted small' });
  let selected = opts.selected ? blockName(opts.selected) : '';
  const limit = opts.limit ?? 240;
  const render = (q: string) => {
    clear(grid);
    const terms = q.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const matches = all.filter((n) => terms.every((t) => n.includes(t)));
    count.textContent = matches.length > limit ? `Showing ${limit} of ${matches.length} — refine your search` : `${matches.length} blocks`;
    for (const n of matches.slice(0, limit)) {
      const btn = h(
        'button',
        {
          class: `block-cell${n === selected ? ' selected' : ''}`,
          title: prettyName(n),
          onclick: () => {
            selected = n;
            grid.querySelectorAll('.selected').forEach((e) => e.classList.remove('selected'));
            btn.classList.add('selected');
            onPick(n);
          },
        },
        h('img', { src: blockIcon(bakery, n), alt: '', loading: 'lazy' }),
      );
      grid.appendChild(btn);
    }
  };
  const search = h('input', { type: 'search', placeholder: 'Search blocks…', class: 'search', oninput: () => render(search.value) });
  render('');
  if (opts.autofocus) setTimeout(() => search.focus(), 0);
  return h('div', { class: 'block-picker' }, search, count, grid);
}

/** The four block icons that represent a palette (wall, roof, beams, path). */
export function paletteSwatches(bakery: BlockBakery, p: Palette): HTMLElement {
  return h(
    'span',
    { class: 'swatches' },
    (['wall', 'roofStairs', 'accent', 'path'] as RoleKey[]).map((r) => (p.roles[r]?.[0] ? h('img', { src: blockIcon(bakery, p.roles[r][0].block), alt: '' }) : null)),
  );
}

/**
 * A palette dropdown that shows each palette's block icons (a native <select> can't show images).
 * The list opens in a floating panel with a filter box; Esc or a click outside closes it.
 */
export function paletteDropdown(bakery: BlockBakery, palettes: Palette[], value: string, onPick: (id: string) => void, placeholder = 'Mixed — pick one for all'): HTMLElement {
  const current = palettes.find((p) => p.id === value);
  const button = h(
    'button',
    { class: 'palette-dropdown', type: 'button', title: 'Choose a palette' },
    current ? paletteSwatches(bakery, current) : null,
    h('span', { class: 'grow' }, current ? current.name : placeholder),
    svgIcon(ICONS.down, 14),
  );
  let panel: HTMLElement | null = null;
  const close = () => {
    panel?.remove();
    panel = null;
    window.removeEventListener('mousedown', outside, true);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', close);
    window.removeEventListener('scroll', onScroll, true);
  };
  const outside = (e: Event) => {
    if (panel && !panel.contains(e.target as Node) && !button.contains(e.target as Node)) close();
  };
  const onScroll = (e: Event) => {
    if (panel && !panel.contains(e.target as Node)) close();
  };
  let first: Palette | undefined;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    } else if (e.key === 'Enter' && first) {
      e.preventDefault();
      pick(first.id);
    }
  };
  const pick = (id: string) => {
    close();
    onPick(id);
  };
  const open = () => {
    const list = h('div', { class: 'palette-options' });
    const render = (q: string) => {
      clear(list);
      const terms = q.toLowerCase().trim().split(/\s+/).filter(Boolean);
      const shown = palettes.filter((p) => terms.every((t) => p.name.toLowerCase().includes(t)));
      first = shown[0];
      for (const p of shown) {
        list.appendChild(
          h('button', { class: `palette-option${p.id === value ? ' active' : ''}`, type: 'button', onclick: () => pick(p.id) }, paletteSwatches(bakery, p), h('span', null, p.name)),
        );
      }
      if (!shown.length) list.appendChild(h('div', { class: 'muted small', style: 'padding: 6px 8px' }, 'No palettes match'));
    };
    const filter = h('input', { type: 'search', class: 'search', placeholder: 'Filter palettes…', oninput: () => render(filter.value) });
    render('');
    panel = h('div', { class: 'palette-popover panel' }, filter, list);
    const r = button.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12;
    const height = Math.min(420, Math.max(below, r.top - 12));
    panel.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - Math.max(r.width, 260) - 8))}px`;
    panel.style.width = `${Math.max(r.width, 260)}px`;
    panel.style.maxHeight = `${height}px`;
    if (below >= 220 || below >= r.top) panel.style.top = `${r.bottom + 4}px`;
    else panel.style.bottom = `${window.innerHeight - r.top + 4}px`;
    document.body.appendChild(panel);
    list.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
    setTimeout(() => filter.focus(), 0);
    window.addEventListener('mousedown', outside, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', onScroll, true);
  };
  button.addEventListener('click', () => (panel ? close() : open()));
  return button;
}

export function blockChip(bakery: BlockBakery, state: string, extra?: Node | null): HTMLElement {
  return h('span', { class: 'chip', title: state }, h('img', { src: blockIcon(bakery, state), alt: '' }), h('span', { class: 'chip-label' }, prettyName(state)), extra ?? null);
}

/** Editors for a block state's properties (facing, half, axis…). */
export function stateEditor(bakery: BlockBakery, state: string, onChange: (s: string) => void): HTMLElement {
  const props = bakery.properties(state);
  const cur = parseState(state).props;
  const skip = new Set(['waterlogged', 'north', 'south', 'east', 'west', 'up', 'shape', 'distance', 'power']);
  const rows = Object.entries(props)
    .filter(([k]) => !skip.has(k))
    .map(([k, values]) =>
      h(
        'label',
        { class: 'field' },
        h('span', null, k),
        h(
          'select',
          { onchange: (e: Event) => onChange(withProps(state, { [k]: (e.target as HTMLSelectElement).value })) },
          values.map((v) => h('option', { value: v, selected: (cur[k] ?? '') === v }, v)),
        ),
      ),
    );
  return h('div', { class: 'state-editor' }, rows);
}

/** `final` is false while a slider is still being dragged. */
export function paramEditor(specs: ParamSpec[], target: Record<string, unknown>, onChange: (key: string, value: unknown, final: boolean) => void): HTMLElement {
  const box = h('div', { class: 'params' });
  // Parameters that only apply to some settings (ridge direction for gable roofs…) come and go.
  const conditional = specs.some((s) => s.show);
  const change = (key: string, value: unknown, final: boolean) => {
    onChange(key, value, final);
    if (final && conditional) render();
  };
  const render = () => {
    clear(box);
    for (const spec of specs) if (!spec.show || spec.show(target)) box.appendChild(field(spec, target, change));
  };
  render();
  return box;
}

function field(spec: ParamSpec, target: Record<string, unknown>, onChange: (key: string, value: unknown, final: boolean) => void): HTMLElement {
  {
    {
      const value = target[spec.key];
      if (spec.type === 'int') {
        const out = h('span', { class: 'value' }, String(value));
        const input = h('input', {
          type: 'range',
          min: spec.min,
          max: spec.max,
          step: 1,
          value: String(value),
          oninput: () => {
            out.textContent = input.value;
            onChange(spec.key, Number(input.value), false);
          },
          onchange: () => onChange(spec.key, Number(input.value), true),
        });
        return h('label', { class: 'field' }, h('span', null, spec.label), input, out);
      }
      if (spec.type === 'bool') {
        return h(
          'label',
          { class: 'field toggle' },
          h('span', null, spec.label),
          h('input', { type: 'checkbox', checked: !!value, onchange: (e: Event) => onChange(spec.key, (e.target as HTMLInputElement).checked, true) }),
          h('span', { class: 'switch' }),
        );
      }
      return h(
        'div',
        { class: 'field' },
        h('span', null, spec.label),
        h(
          'div',
          { class: 'segmented' },
          spec.options.map((o) =>
            h(
              'button',
              {
                class: o === value ? 'active' : '',
                onclick: (e: Event) => {
                  const btn = e.currentTarget as HTMLElement;
                  btn.parentElement!.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
                  btn.classList.add('active');
                  onChange(spec.key, o, true);
                },
              },
              o,
            ),
          ),
        ),
      );
    }
  }
}

export function modal(title: string, body: Node, opts: { wide?: boolean; onClose?: () => void } = {}): { close: () => void; el: HTMLElement } {
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.remove();
    window.removeEventListener('keydown', onKey, true);
    opts.onClose?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      // Only the topmost dialog reacts.
      const all = document.querySelectorAll('.modal-backdrop');
      if (all[all.length - 1] !== backdrop) return;
      e.stopPropagation();
      close();
    }
  };
  const dialog = h(
    'div',
    { class: `modal${opts.wide ? ' wide' : ''}` },
    h('div', { class: 'modal-head' }, h('h2', null, title), h('button', { class: 'icon-btn', title: 'Close', onclick: close }, svgIcon(ICONS.close, 18))),
    h('div', { class: 'modal-body' }, body),
  );
  const backdrop = h('div', { class: 'modal-backdrop', onmousedown: (e: Event) => e.target === backdrop && close() }, dialog);
  window.addEventListener('keydown', onKey, true);
  document.body.appendChild(backdrop);
  return { close, el: dialog };
}

export function toast(msg: string, kind: 'info' | 'error' = 'info'): void {
  const t = h('div', { class: `toast ${kind}` }, msg);
  document.body.appendChild(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 400);
  }, kind === 'error' ? 6000 : 3000);
}
