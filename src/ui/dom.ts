type Child = Node | string | number | null | undefined | false | Child[];
type Props = Record<string, unknown> & { class?: string; style?: string };

/** Tiny hyperscript helper: h('div', { class: 'x', onclick: fn }, children...) */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
      else if (k === 'class') el.className = String(v);
      else if (k === 'style') el.setAttribute('style', String(v));
      else if (k in el && typeof v !== 'string') (el as unknown as Record<string, unknown>)[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, children);
  return el;
}

function append(el: Node, children: Child[]) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el: HTMLElement): HTMLElement {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

export function svgIcon(path: string, size = 22): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.innerHTML = path;
  return svg;
}

export const ICONS: Record<string, string> = {
  interior: '<path d="M3 4h18v16H3z"/><path d="M11 4v7H3M11 15v5M15 11h6M11 11h1"/>',
  look: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  door: '<path d="M6 21V4a1 1 0 011-1h10a1 1 0 011 1v17"/><path d="M3 21h18"/><circle cx="14.5" cy="12.5" r="1"/>',
  stairs: '<path d="M3 20h5v-4h4v-4h4V8h5"/><path d="M3 20h18"/>',
  ladder: '<path d="M7 3v18M17 3v18M7 7h10M7 12h10M7 17h10"/>',
  spiral: '<circle cx="12" cy="12" r="2"/><path d="M12 3a9 9 0 019 9M21 12a9 9 0 01-9 9M12 21a9 9 0 01-9-9M3 12a7 7 0 017-7"/>',
  opening: '<path d="M3 20V5h5v15M16 20V5h5v15"/><path d="M8 7h8"/><path d="M3 20h18"/>',
  dollhouse: '<path d="M3 10l9-7 9 7"/><path d="M5 9v12h14V9"/><path d="M5 15h14M12 9v12"/>',
  plan: '<path d="M3 3h18v18H3z"/><path d="M3 12h9v9M12 3v5M16 12h5"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 17l.7 1.8 1.8.7-1.8.7L19 22l-.7-1.8-1.8-.7 1.8-.7z"/>',
  select: '<path d="M5 3l13 8-6 1.5L9 19z"/>',
  house: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-5h4v5"/>',
  tower: '<path d="M6 21V9h12v12z"/><path d="M6 9V5h2v2h2V5h4v2h2V5h2v4"/><path d="M11 21v-4h2v4"/>',
  wall: '<path d="M3 7h18v12H3z"/><path d="M3 11h18M3 15h18M8 7v4M14 7v4M11 11v4M17 11v4M8 15v4M14 15v4"/>',
  path: '<path d="M5 21c0-5 6-5 6-9s-5-4-5-8"/><path d="M13 21c0-5 6-5 6-9s-5-4-5-8" stroke-dasharray="2 2.5"/>',
  tree: '<path d="M12 21v-5"/><path d="M12 3c-4 0-6 3-6 6 0 3 2.5 6 6 6s6-3 6-6c0-3-2-6-6-6z"/>',
  block: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12L4 7.5M12 12v9"/>',
  erase: '<path d="M16 3l5 5-11 11H5l-2-2z"/><path d="M9 10l5 5"/><path d="M10 21h11"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 010 10h-3"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 000 10h3"/>',
  palette: '<path d="M12 3a9 9 0 100 18c1.5 0 2-1 2-2s-1-1.5-1-2.5 1-1.5 2-1.5h2a4 4 0 004-4c0-4.5-4-8-9-8z"/><circle cx="7.5" cy="11" r="1.2"/><circle cx="10" cy="7" r="1.2"/><circle cx="15" cy="7" r="1.2"/>',
  export: '<path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M4 21h16"/>',
  open: '<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>',
  save: '<path d="M5 3h11l5 5v11a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2z"/><path d="M7 3v6h8V3M7 21v-7h10v7"/>',
  new: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5M12 11v6M9 14h6"/>',
  cube: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/>',
  walk: '<circle cx="13" cy="4.5" r="1.8"/><path d="M9 21l2.5-6 2.5 2v4M11.5 15l1-5.5L9 11l-1 3M12.5 9.5l2.5 2.5 3 1"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1.1"/><circle cx="15" cy="15" r="1.1"/><circle cx="15" cy="9" r="1.1"/><circle cx="9" cy="15" r="1.1"/>',
  focus: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  garden: '<path d="M12 21v-6"/><path d="M12 15c-3 0-5-2-5-5 3 0 5 2 5 5zM12 15c3 0 5-2 5-5-3 0-5 2-5 5z"/><circle cx="12" cy="6" r="2.2"/><path d="M4 21h16"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z"/>',
  cloud: '<path d="M7 18h10a4 4 0 00.5-8 6 6 0 00-11.4 1.5A3.3 3.3 0 007 18z"/>',
  rain: '<path d="M7 14h10a4 4 0 00.5-8 6 6 0 00-11.4 1.5A3.3 3.3 0 007 14z"/><path d="M8 17l-1 3M12 17l-1 3M16 17l-1 3"/>',
  snow: '<path d="M7 13h10a4 4 0 00.5-8 6 6 0 00-11.4 1.5A3.3 3.3 0 007 13z"/><path d="M8 17h.01M12 19h.01M16 17h.01M10 21h.01M14 21h.01"/>',
  fog: '<path d="M4 9h16M3 13h18M5 17h14"/>',
  play: '<path d="M8 5l11 7-11 7z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  attach: '<path d="M3 11l7-6 7 6"/><path d="M5 10v10h10V10"/><path d="M19 13v6M16 16h6"/>',
  porch: '<path d="M3 10l7-6 7 6"/><path d="M5 9v11h10V9"/><path d="M15 12l6 2v6M21 20h-6"/>',
  balcony: '<path d="M6 3h12v18H6z"/><path d="M3 13h18M4 13v4M8 13v4M12 13v4M16 13v4M20 13v4M3 17h18"/><path d="M10 6h4v5h-4z"/>',
  bay: '<path d="M4 3v18M4 7h6l3 3v6l-3 3H4"/><path d="M8 10h3M8 15h3"/>',
  dormer: '<path d="M2 18L12 6l10 12"/><path d="M9 14v-3l3-3 3 3v3z"/>',
  leanTo: '<path d="M3 11l6-6 6 6"/><path d="M4 10v10h10V10"/><path d="M14 12l7 3v5h-7"/>',
  turret: '<path d="M8 21V10h8v11"/><path d="M7 10l5-7 5 7z"/><path d="M11 21v-4h2v4"/>',
  gallery: '<path d="M8 21V3h8v18"/><path d="M4 12h16M4 12v3M20 12v3M4 15h16"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 015 0c0 1.5-2.5 2-2.5 3.5M12 17h.01"/>',
};
