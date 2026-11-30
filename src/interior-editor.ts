// The interior editor: look into a building as a dollhouse or one floor at a time from above,
// paint partition walls, place doors and stairs, pick room types, and randomize or clear floors.

import type { App } from './app';
import type { Side } from './gen/features';
import { buildingInfo } from './gen/interior';
import { autoTypes, exteriorDoor, fitStair, type ResolvedFloor, type ResolvedInterior, type Room, SIDES4, step } from './gen/interior/layout';
import { defaultInterior, type Density, type FloorPlan, type InteriorPlan, ROOM_INFO, ROOM_TYPES, type RoomType, type StairSpec } from './gen/interior/plan';
import { ck, unck } from './gen/interior/space';
import type { HouseShape, TowerShape } from './gen/shapes';
import { h } from './ui/dom';
import { MOUSE } from 'three';

export type InteriorTool = 'look' | 'wall' | 'door' | 'join' | 'stairs' | 'ladder' | 'spiral' | 'erase';

export const INTERIOR_TOOLS: { id: InteriorTool; label: string; key: string; hint: string }[] = [
  { id: 'look', label: 'Look', key: '1', hint: 'Look around: drag to orbit, scroll to zoom. Click a room name to change what the room is.' },
  { id: 'wall', label: 'Walls', key: '2', hint: 'Drag across the floor to draw a wall. Start on a wall to take it away instead.' },
  { id: 'door', label: 'Doors', key: '3', hint: 'Click a wall: door → open doorway → no door. Works on outside walls too.' },
  { id: 'join', label: 'Opening', key: '4', hint: 'Click a wall between rooms: open plan → beam → archway → full wall. Changes that whole stretch of wall.' },
  { id: 'stairs', label: 'Stairs', key: '5', hint: 'Press on the floor and drag the way the stairs should climb. Shift keeps the old stairs.' },
  { id: 'ladder', label: 'Ladder', key: '6', hint: 'Click next to a wall to put a ladder up to the floor above. Shift keeps the old way up.' },
  { id: 'spiral', label: 'Spiral', key: '7', hint: 'Click the centre of a free 3×3 area for spiral stairs. Click it again to turn it.' },
  { id: 'erase', label: 'Erase', key: '8', hint: 'Click or drag over walls, doors and stairs to remove them.' },
];

type Building = HouseShape | TowerShape;

interface Drag {
  kind: 'wall' | 'stairs';
  start: [number, number];
  cur: [number, number];
  /** Wall drags that start on a wall take walls away. */
  erase: boolean;
  shift: boolean;
}

export class InteriorEditor {
  shapeId: string | null = null;
  view: 'dollhouse' | 'plan' = 'dollhouse';
  level = 0;
  tool: InteriorTool = 'look';
  private saved: ReturnType<App['view']['saveCamera']> | null = null;
  private cutKey = '';
  private overlayKey = '';
  private labelKey = '';
  private drag: Drag | null = null;
  private hover: [number, number] | null = null;
  private menu: HTMLElement | null = null;

  constructor(private app: App) {}

  get active(): boolean {
    return this.shapeId !== null;
  }

  get shape(): Building | undefined {
    const s = this.app.shape(this.shapeId);
    return s && (s.kind === 'house' || s.kind === 'tower') ? s : undefined;
  }

  get resolved(): ResolvedInterior | null {
    return this.shapeId ? this.app.interiorOf(this.shapeId) : null;
  }

  get floor(): ResolvedFloor | undefined {
    return this.resolved?.floors[this.level];
  }

  get levelCount(): number {
    return this.resolved?.levels.length ?? 0;
  }

  // ---- mode ------------------------------------------------------------------------------------

  enter(id: string): void {
    const s = this.app.shape(id);
    if (!s || (s.kind !== 'house' && s.kind !== 'tower')) return;
    if (this.shapeId === id) return;
    if (!this.active) this.saved = this.app.view.saveCamera();
    this.shapeId = id;
    this.tool = 'look';
    this.view = 'dollhouse';
    this.app.rebuild();
    this.level = Math.max(0, this.levelCount - 1);
    document.body.classList.add('interior');
    this.syncMouse();
    this.frameView();
    this.app.emit('interior');
  }

  exit(): void {
    if (!this.active) return;
    this.shapeId = null;
    this.drag = null;
    this.closeMenu();
    document.body.classList.remove('interior');
    this.syncMouse();
    const v = this.app.view;
    v.setCutaway(null);
    v.setTiles([]);
    v.setMarks([]);
    v.setLabels([]);
    v.setCursor(null);
    if (this.saved) v.restoreCamera(this.saved);
    this.saved = null;
    this.cutKey = '';
    this.overlayKey = '';
    this.labelKey = '';
    this.resolvedSeen = null;
    this.app.emit('interior');
  }

  setView(view: 'dollhouse' | 'plan'): void {
    this.view = view;
    this.frameView();
    this.app.emit('interior');
  }

  setLevel(i: number): void {
    const n = this.levelCount;
    if (!n) return;
    this.level = Math.max(0, Math.min(n - 1, i));
    if (this.view === 'plan') this.frameView();
    this.app.emit('interior');
  }

  setTool(t: InteriorTool): void {
    this.tool = t;
    this.drag = null;
    this.syncMouse();
    this.app.emit('interior');
  }

  /** In Look mode the left button orbits too; other tools use it to edit. */
  private syncMouse(): void {
    const c = this.app.view.controls;
    c.mouseButtons = { ...c.mouseButtons, LEFT: this.active && this.tool === 'look' ? MOUSE.ROTATE : null };
  }

  /** Point the camera at the building (dollhouse) or straight down on the floor (plan). */
  private frameView(): void {
    const r = this.resolved;
    const v = this.app.view;
    const b = this.shapeId ? this.app.boundsOf([this.shapeId]) : null;
    if (!r || !b) return;
    const L = r.levels[this.level];
    const cx = (b.min[0] + b.max[0] + 1) / 2;
    const cz = (b.min[2] + b.max[2] + 1) / 2;
    const size = Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) + 1;
    if (this.view === 'plan' && L) v.lookDown(cx, L.y, cz, size);
    else {
      v.frameBounds(b);
      // From a little higher than usual, so you see into the rooms.
      const t = v.controls.target;
      const off = v.camera.position.clone().sub(t);
      const flat = Math.hypot(off.x, off.z);
      if (flat < 1e-3) off.set(1, 0, 1);
      const dist = off.length();
      const dir = off.setY(0).normalize();
      v.camera.position.copy(t).addScaledVector(dir, dist * 0.8).setY(t.y + dist * 0.62);
      v.controls.update();
    }
  }

  // ---- per frame -------------------------------------------------------------------------------

  /** Keep the cutaway, room tiles and labels in step with the camera and the building. */
  frame(): void {
    if (!this.active) return;
    const s = this.shape;
    const r = this.resolved;
    if (!s || !r) {
      this.exit();
      return;
    }
    if (this.level >= r.levels.length) this.level = Math.max(0, r.levels.length - 1);
    const v = this.app.view;
    const b = this.app.boundsOf([s.id]);
    if (!b) return;
    const cx = (b.min[0] + b.max[0] + 1) / 2;
    const cz = (b.min[2] + b.max[2] + 1) / 2;
    // Which outside walls face the camera (they're cut away in the dollhouse).
    const cam = v.camera.position;
    const dx = cam.x - cx;
    const dz = cam.z - cz;
    const dist = Math.hypot(dx, dz) || 1;
    const sideX = this.view === 'plan' ? 0 : dx < -0.3 * dist ? -1 : dx > 0.3 * dist ? 1 : 0;
    const sideZ = this.view === 'plan' ? 0 : dz < -0.3 * dist ? -1 : dz > 0.3 * dist ? 1 : 0;
    const world = this.app.world;
    const key = JSON.stringify([s.id, this.view, this.level, sideX, sideZ]);
    if (key !== this.cutKey || this.cutWorld !== world) {
      this.cutKey = key;
      this.cutWorld = world;
      this.applyCut(r, b, sideX, sideZ);
    }
    this.updateOverlays(r);
  }

  private cutWorld: unknown = null;

  private applyCut(r: ResolvedInterior, b: { min: number[]; max: number[] }, sideX: number, sideZ: number): void {
    const levels = r.levels;
    const L = levels[this.level];
    if (!L) return;
    const maxHead = Math.max(2, ...L.head.values());
    const ceil = this.level < levels.length - 1 ? levels[this.level + 1].y - 1 : L.y + maxHead;
    // Interior extents per floor, for cutting the walls in front.
    const ext = levels.map((l) => {
      let x0 = Infinity;
      let x1 = -Infinity;
      let z0 = Infinity;
      let z1 = -Infinity;
      for (const c of l.cells) {
        const [x, z] = unck(c);
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        z0 = Math.min(z0, z);
        z1 = Math.max(z1, z);
      }
      return { y: l.y, x0, x1, z0, z1 };
    });
    const extAt = (y: number) => {
      let e = ext[0];
      for (const x of ext) if (y >= x.y - 1) e = x;
      return e;
    };
    const roof = this.app.roofCells;
    const [bx0, bz0, bx1, bz1] = [b.min[0] - 1, b.min[2] - 1, b.max[0] + 1, b.max[2] + 1];
    const base = levels[0]?.y ?? 0;
    this.app.view.setCutaway((x, y, z, k) => {
      if (x < bx0 || x > bx1 || z < bz0 || z > bz1) return false;
      if (y >= ceil || roof.has(k)) return true;
      if (y < base) return false;
      const e = extAt(y);
      return (sideX < 0 && x < e.x0) || (sideX > 0 && x > e.x1) || (sideZ < 0 && z < e.z0) || (sideZ > 0 && z > e.z1);
    });
  }

  private updateOverlays(r: ResolvedInterior): void {
    const f = r.floors[this.level];
    const v = this.app.view;
    if (!f) return;
    // Marks for what's being drawn.
    const marks = this.previewCells(f);
    const y = f.level.y;
    // Rooms and labels change with the building; the cursor and marks with the mouse.
    const roomKey = JSON.stringify([this.view, this.level, this.tool, f.rooms.map((rm) => [rm.type, rm.auto, rm.label, rm.cells[0], rm.cells.length])]);
    const fresh = this.resolvedSeen !== r;
    this.resolvedSeen = r;
    if (roomKey !== this.labelKey || fresh) {
      this.labelKey = roomKey;
      this.updateRooms(f);
    }
    const key = JSON.stringify([marks, this.hover, this.tool, this.drag !== null]);
    if (key === this.overlayKey) return;
    this.overlayKey = key;
    if (marks) v.setMarks(marks.cells, marks.height, marks.color);
    else v.setMarks([]);
    if (this.hover && this.tool !== 'look' && !this.drag) v.setCursor([this.hover[0], y, this.hover[1]], this.tool === 'erase' ? 0xff6b6b : 0x9ff0a0);
    else v.setCursor(null);
  }

  private resolvedSeen: ResolvedInterior | null = null;

  /** Room tiles (floor plan, or while editing) and the clickable room names. */
  private updateRooms(f: ResolvedFloor): void {
    const v = this.app.view;
    const y = f.level.y;
    // Coloured rooms in the floor plan.
    const tiles: { x: number; y: number; z: number; color: number }[] = [];
    if (this.view === 'plan' || this.tool !== 'look') {
      for (const room of f.rooms) {
        const color = parseInt(ROOM_INFO[room.type].color.slice(1), 16);
        for (const c of room.cells) {
          const [x, z] = unck(c);
          tiles.push({ x, y, z, color });
        }
      }
    }
    v.setTiles(tiles);
    // Room names: click to change the room.
    const shown = [f];
    v.setLabels(
      shown.flatMap((fl) =>
        fl.rooms
          .filter((rm) => rm.cells.length >= 2)
          .map((rm) => ({
            x: rm.label[0] + 0.5,
            y: fl.level.y + 0.4,
            z: rm.label[1] + 0.5,
            text: ROOM_INFO[rm.type].label + (rm.auto ? '' : ' •'),
            color: ROOM_INFO[rm.type].color,
            title: `${fl.level.name}: ${ROOM_INFO[rm.type].hint}. Click to change.`,
            onClick: (e: MouseEvent) => this.openMenu(e.currentTarget as HTMLElement, fl.level.index, rm),
          })),
      ),
    );
  }

  private previewCells(f: ResolvedFloor): { cells: [number, number, number][]; height: number; color: number } | null {
    const d = this.drag;
    const y = f.level.y;
    if (d?.kind === 'wall') {
      const cells = this.lineCells(f, d.start, d.cur).map(([x, z]) => [x, y, z] as [number, number, number]);
      return { cells, height: Math.max(2, f.level.height), color: d.erase ? 0xff6b6b : 0x9ff0a0 };
    }
    if (d?.kind === 'stairs') {
      const spec = this.stairFromDrag(d);
      if (!spec) return null;
      const res = this.checkStair(spec, d.shift);
      const up = this.resolved?.levels[this.level + 1];
      const R = up ? up.y - y : 4;
      const cells: [number, number, number][] = [];
      for (let i = 0; i < R; i++) {
        const c = step(ck(spec.x, spec.z), spec.dir, i);
        const [x, z] = unck(c);
        cells.push([x, y + i, z]);
      }
      return { cells, height: 1, color: typeof res === 'string' ? 0xff6b6b : 0x9ff0a0 };
    }
    return null;
  }

  // ---- input -------------------------------------------------------------------------------------

  /** The floor cell under the pointer (on the current floor's level). */
  private cellAt(ndc: [number, number]): { c: [number, number]; frac: [number, number] } | null {
    const L = this.resolved?.levels[this.level];
    if (!L) return null;
    const p = this.app.view.planePoint(ndc[0], ndc[1], L.y);
    if (!p) return null;
    return { c: [Math.floor(p.x), Math.floor(p.z)], frac: [p.x - Math.floor(p.x), p.z - Math.floor(p.z)] };
  }

  pointerDown(ndc: [number, number], e: PointerEvent): void {
    this.closeMenu();
    const f = this.floor;
    const at = this.cellAt(ndc);
    if (!f || !at || this.tool === 'look') return;
    const [x, z] = at.c;
    const c = ck(x, z);
    switch (this.tool) {
      case 'wall':
        this.drag = { kind: 'wall', start: at.c, cur: at.c, erase: f.walls.has(c) && !f.doors.has(c), shift: e.shiftKey };
        break;
      case 'erase':
        // A door goes on its own (the wall stays); walls can be dragged over.
        if (f.walls.has(c) && !f.doors.has(c)) this.drag = { kind: 'wall', start: at.c, cur: at.c, erase: true, shift: false };
        else this.eraseAt(f, c);
        break;
      case 'stairs':
        this.drag = { kind: 'stairs', start: at.c, cur: at.c, erase: false, shift: e.shiftKey };
        break;
      case 'door':
        this.toggleDoor(f, c);
        break;
      case 'join':
        this.cycleJoin(f, c);
        break;
      case 'ladder':
        this.placeLadder(c, at.frac, e.shiftKey);
        break;
      case 'spiral':
        this.placeSpiral(f, c, e.shiftKey);
        break;
    }
    this.overlayKey = '';
  }

  /** The pointer went away mid-drag: drop the drag without applying it. */
  cancelDrag(): void {
    this.drag = null;
    this.overlayKey = '';
  }

  pointerMove(ndc: [number, number]): void {
    const at = this.cellAt(ndc);
    this.hover = at ? at.c : null;
    if (this.drag && at) this.drag.cur = at.c;
  }

  pointerUp(): void {
    const d = this.drag;
    this.drag = null;
    const f = this.floor;
    if (!d || !f) return;
    if (d.kind === 'wall') {
      const cells = this.lineCells(f, d.start, d.cur);
      if (!cells.length) return;
      this.editFloor(this.level, (fp) => {
        const local = new Set(fp.walls.map(([x, z]) => `${x},${z}`));
        for (const [x, z] of cells) {
          const k = this.local(x, z).join(',');
          if (d.erase) local.delete(k);
          else local.add(k);
        }
        fp.walls = [...local].map((k) => k.split(',').map(Number) as [number, number]);
        if (d.erase) {
          const gone = new Set(cells.map(([x, z]) => this.local(x, z).join(',')));
          fp.doors = fp.doors.filter((p) => !gone.has(p.join(',')));
          fp.arches = (fp.arches ?? []).filter((p) => !gone.has(p.join(',')));
        }
      });
    } else if (d.kind === 'stairs') {
      const spec = this.stairFromDrag(d);
      if (spec) this.placeStair(spec, d.shift);
    }
  }

  /** Keys while editing: true if handled. */
  keyDown(e: KeyboardEvent): boolean {
    const k = e.key.toLowerCase();
    if (k === 'escape') {
      if (this.menu) this.closeMenu();
      else if (this.drag) this.drag = null;
      else if (this.tool !== 'look') this.setTool('look');
      else this.exit();
      return true;
    }
    if (k === 'pageup' || k === 'arrowup') {
      this.setLevel(this.level + 1);
      return true;
    }
    if (k === 'pagedown' || k === 'arrowdown') {
      this.setLevel(this.level - 1);
      return true;
    }
    if (k === 'tab' || k === 'v') {
      e.preventDefault();
      this.setView(this.view === 'plan' ? 'dollhouse' : 'plan');
      return true;
    }
    if (k === 'i') {
      this.exit();
      return true;
    }
    const t = INTERIOR_TOOLS.find((x) => x.key === e.key);
    if (t && !e.shiftKey) {
      this.setTool(t.id);
      return true;
    }
    return false;
  }

  // ---- edits --------------------------------------------------------------------------------------

  private local(x: number, z: number): [number, number] {
    const o = this.resolved?.origin ?? [0, 0];
    return [x - o[0], z - o[1]];
  }

  private plan(): InteriorPlan | null {
    const s = this.shape;
    if (!s) return null;
    if (!s.interior) s.interior = defaultInterior();
    return s.interior;
  }

  /**
   * Change one floor's plan. An automatic floor is first turned into a custom one holding exactly
   * what it showed, so the edit lands on the layout you were looking at.
   */
  editFloor(i: number, fn: (fp: FloorPlan) => void): void {
    const plan = this.plan();
    const rf = this.resolved?.floors[i];
    if (!plan || !rf) return;
    while (plan.floors.length <= i) plan.floors.push(null);
    let fp = plan.floors[i];
    if (!fp || fp.mode === 'auto') {
      fp = JSON.parse(JSON.stringify(rf.plan)) as FloorPlan;
      fp.mode = 'custom';
      plan.floors[i] = fp;
    }
    fn(fp);
    plan.enabled = true;
    this.app.commit();
    this.app.rebuild();
    this.overlayKey = '';
    this.app.emit('interior');
  }

  private lineCells(f: ResolvedFloor, a: [number, number], b: [number, number]): [number, number][] {
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const alongX = Math.abs(dx) >= Math.abs(dz);
    const n = alongX ? Math.abs(dx) : Math.abs(dz);
    const s = Math.sign(alongX ? dx : dz);
    const out: [number, number][] = [];
    for (let i = 0; i <= n; i++) {
      const p: [number, number] = alongX ? [a[0] + s * i, a[1]] : [a[0], a[1] + s * i];
      if (f.level.cells.has(ck(p[0], p[1]))) out.push(p);
    }
    return out;
  }

  private toggleDoor(f: ResolvedFloor, c: string): void {
    const [x, z] = unck(c);
    const key = this.local(x, z).join(',');
    if (f.walls.has(c)) {
      // A door needs floor on both sides (and wall at both ends).
      const ok = (['south', 'east'] as Side[]).some((d) => {
        const a = step(c, d);
        const b = step(c, d === 'south' ? 'north' : 'west');
        const p = step(c, d === 'south' ? 'east' : 'south');
        const q = step(c, d === 'south' ? 'west' : 'north');
        return f.roomOf.has(a) && f.roomOf.has(b) && !f.roomOf.has(p) && !f.roomOf.has(q);
      });
      if (!ok) {
        this.app.setStatus('Doors go in a straight wall between two rooms');
        return;
      }
      this.editFloor(this.level, (fp) => {
        const arches = fp.arches ?? [];
        if (fp.doors.some((p) => p.join(',') === key)) {
          fp.doors = fp.doors.filter((p) => p.join(',') !== key);
          fp.arches = [...arches, this.local(x, z)];
          this.app.setStatus('Open doorway');
        } else if (arches.some((p) => p.join(',') === key)) {
          fp.arches = arches.filter((p) => p.join(',') !== key);
          this.app.setStatus('Doorway removed');
        } else {
          fp.doors.push(this.local(x, z));
          this.app.setStatus('Door added');
        }
      });
      return;
    }
    const space = this.shapeId ? this.app.interiorSpace(this.shapeId) : null;
    if (!f.level.cells.has(c) && space && exteriorDoor(c, f.level, space)) {
      this.editFloor(this.level, (fp) => {
        if (fp.doors.some((p) => p.join(',') === key)) {
          fp.doors = fp.doors.filter((p) => p.join(',') !== key);
          this.app.setStatus('Outside door removed');
        } else {
          fp.doors.push(this.local(x, z));
          this.app.setStatus('Outside door added');
        }
      });
      return;
    }
    if (f.doors.has(c) && f.doors.get(c)!.exterior) {
      this.editFloor(this.level, (fp) => (fp.doors = fp.doors.filter((p) => p.join(',') !== key)));
      return;
    }
    this.app.setStatus('Click a wall to put a door in it');
  }

  /** Open up a stretch of wall between rooms (or close it again). */
  private cycleJoin(f: ResolvedFloor, c: string): void {
    if (!f.walls.has(c) || f.doors.has(c)) {
      this.app.setStatus('Click a wall between two rooms');
      return;
    }
    // The straight stretch of wall through this cell, up to doors and junctions.
    const [x, z] = unck(c);
    const alongX = f.walls.has(ck(x + 1, z)) || f.walls.has(ck(x - 1, z));
    const [a, b] = alongX ? (['east', 'west'] as Side[]) : (['south', 'north'] as Side[]);
    const across = alongX ? (['north', 'south'] as Side[]) : (['east', 'west'] as Side[]);
    const run = [c];
    for (const d of [a, b]) {
      let n = step(c, d);
      while (f.walls.has(n) && !f.doors.has(n) && !across.some((p) => f.walls.has(step(n, p)))) {
        run.push(n);
        n = step(n, d);
      }
    }
    const order = [undefined, 'open', 'beam', 'arch'] as const;
    const next = order[(order.indexOf(f.joins.get(c) as (typeof order)[number]) + 1) % order.length];
    const keys = new Set(run.map((r) => this.local(...unck(r)).join(',')));
    this.editFloor(this.level, (fp) => {
      fp.joins = (fp.joins ?? []).filter(([jx, jz]) => !keys.has(`${jx},${jz}`));
      if (next) for (const r of run) fp.joins.push([...this.local(...unck(r)), next]);
    });
    this.app.setStatus(next === 'open' ? 'Open plan: no wall here' : next === 'beam' ? 'A beam across the ceiling' : next === 'arch' ? 'A wide archway' : 'Full wall');
  }

  /** Stairs being dragged out: from the press point, climbing the way of the drag. */
  private stairFromDrag(d: Drag): StairSpec | null {
    const dx = d.cur[0] - d.start[0];
    const dz = d.cur[1] - d.start[1];
    const [x, z] = d.start;
    if (!dx && !dz) {
      // Just a click: the first way that fits.
      for (const dir of SIDES4) {
        const spec: StairSpec = { kind: 'straight', x, z, dir };
        if (typeof this.checkStair(spec, d.shift) !== 'string') return spec;
      }
      return { kind: 'straight', x, z, dir: 'north' };
    }
    const dir: Side = Math.abs(dx) >= Math.abs(dz) ? (dx > 0 ? 'east' : 'west') : dz > 0 ? 'south' : 'north';
    return { kind: 'straight', x, z, dir };
  }

  /** Would these stairs (world coordinates) fit? The error message if not. */
  private checkStair(spec: StairSpec, keepOld: boolean): ReturnType<typeof fitStair> {
    const r = this.resolved;
    const f = r?.floors[this.level];
    const up = r?.floors[this.level + 1];
    const space = this.shapeId ? this.app.interiorSpace(this.shapeId) : null;
    if (!r || !f || !space) return 'Nothing to build on';
    if (!up) return 'This is the top floor: stairs go up from the floor below';
    const old = new Set(keepOld ? f.up.flatMap((s) => [...s.lowerUsed]) : []);
    const below = new Set(f.down.flatMap((s) => [...s.upperUsed, ...s.upperKeep]));
    return fitStair(spec, f.level, up.level, space, (c, upper) => (upper ? up.entrances.has(c) : below.has(c) || old.has(c) || f.doors.has(c)), (c) => f.walls.has(c) && !f.doors.has(c));
  }

  private placeStair(spec: StairSpec, keepOld: boolean): boolean {
    const res = this.checkStair(spec, keepOld);
    if (typeof res === 'string') {
      this.app.setStatus(res);
      return false;
    }
    const [lx, lz] = this.local(spec.x, spec.z);
    const localSpec: StairSpec = { ...spec, x: lx, z: lz };
    this.editFloor(this.level, (fp) => {
      fp.stairs = keepOld ? [...fp.stairs.filter((s) => !(s.x === lx && s.z === lz)), localSpec] : [localSpec];
    });
    this.app.setStatus(spec.kind === 'ladder' ? 'Ladder placed' : spec.kind === 'spiral' ? 'Spiral stairs placed' : 'Stairs placed');
    return true;
  }

  private placeLadder(c: string, frac: [number, number], keepOld: boolean): void {
    const [x, z] = unck(c);
    // The wall nearest the click first.
    const dist: Record<Side, number> = { west: frac[0], east: 1 - frac[0], north: frac[1], south: 1 - frac[1] };
    const order = [...SIDES4].sort((a, b) => dist[a] - dist[b]);
    let last = 'Ladders go next to a wall';
    for (const dir of order) {
      const res = this.checkStair({ kind: 'ladder', x, z, dir }, keepOld);
      if (typeof res !== 'string') {
        this.placeStair({ kind: 'ladder', x, z, dir }, keepOld);
        return;
      }
      if (dir === order[0]) last = res;
    }
    this.app.setStatus(last);
  }

  private placeSpiral(f: ResolvedFloor, c: string, keepOld: boolean): void {
    const [x, z] = unck(c);
    const [lx, lz] = this.local(x, z);
    // Clicking an existing spiral's centre turns it.
    const existing = f.up.find((s) => s.spec.kind === 'spiral' && s.spec.x === lx && s.spec.z === lz);
    const first = existing ? (existing.spec.start ?? 0) + 1 : 0;
    let err = '';
    for (let i = 0; i < 8; i++) {
      const spec: StairSpec = { kind: 'spiral', x, z, dir: 'north', start: (first + i) % 8 };
      const res = this.checkStair(spec, existing ? false : keepOld);
      if (typeof res === 'string') {
        err ||= res;
        continue;
      }
      this.placeStair(spec, existing ? false : keepOld);
      return;
    }
    this.app.setStatus(err);
  }

  private eraseAt(f: ResolvedFloor, c: string): void {
    const [x, z] = unck(c);
    const key = this.local(x, z).join(',');
    if (f.doors.has(c)) {
      const before = f.doors.size;
      this.editFloor(this.level, (fp) => {
        fp.doors = fp.doors.filter((p) => p.join(',') !== key);
        fp.arches = (fp.arches ?? []).filter((p) => p.join(',') !== key);
      });
      const after = this.floor?.doors.size ?? 0;
      this.app.setStatus(after >= before ? 'Door removed. Every room keeps a way in, so another door was added: draw your own first to choose where' : 'Door removed');
      return;
    }
    // Stairs going up from here, or coming up from the floor below.
    const up = f.up.find((s) => s.lowerUsed.has(c));
    if (up) {
      this.editFloor(this.level, (fp) => (fp.stairs = fp.stairs.filter((s) => !(s.x === up.spec.x && s.z === up.spec.z && s.kind === up.spec.kind))));
      this.app.setStatus('Stairs removed');
      return;
    }
    const down = f.down.find((s) => s.upperUsed.has(c));
    if (down && this.level > 0) {
      this.editFloor(this.level - 1, (fp) => (fp.stairs = fp.stairs.filter((s) => !(s.x === down.spec.x && s.z === down.spec.z && s.kind === down.spec.kind))));
      this.app.setStatus('Stairs from the floor below removed');
    }
  }

  /** Walk around inside, starting in the biggest room of the floor being shown. */
  walkIn(): void {
    const f = this.floor;
    if (!f) return;
    const world = this.app.world;
    const y = f.level.y;
    const free = (c: string) => {
      const [x, z] = unck(c);
      const a = world.get(x, y, z) ?? '';
      return (!a || /carpet/.test(a)) && !world.get(x, y + 1, z) && !f.used.has(c);
    };
    const room = [...f.rooms].sort((a, b) => b.cells.length - a.cells.length)[0];
    if (!room) return;
    const [lx, lz] = room.label;
    const spot = [...room.cells].filter(free).sort((a, b) => {
      const [ax, az] = unck(a);
      const [bx, bz] = unck(b);
      return Math.hypot(ax - lx, az - lz) - Math.hypot(bx - lx, bz - lz);
    })[0];
    if (!spot) return;
    const [x, z] = unck(spot);
    // Face the middle of the building.
    const b = this.app.boundsOf([this.shapeId!]);
    const mx = b ? (b.min[0] + b.max[0] + 1) / 2 : x;
    const mz = b ? (b.min[2] + b.max[2] + 1) / 2 : z;
    const yaw = (Math.atan2(-(mx - x - 0.5), mz - z - 0.5) * 180) / Math.PI;
    this.app.walk();
    this.app.view.walk.placePlayer(x + 0.5, y, z + 0.5, yaw);
  }

  // ---- floor and building actions ------------------------------------------------------------------

  /** A new automatic layout for one floor (or every floor). */
  randomize(i: number | 'all'): void {
    const plan = this.plan();
    if (!plan) return;
    const n = this.levelCount;
    const idx = i === 'all' ? [...Array(n).keys()] : [i];
    while (plan.floors.length < n) plan.floors.push(null);
    for (const j of idx) plan.floors[j] = { mode: 'auto', seed: Math.floor(Math.random() * 1e6), walls: [], doors: [], rooms: [], stairs: [] };
    plan.enabled = true;
    this.app.commit();
    this.app.rebuild();
    this.app.emit('interior');
  }

  /** Empty a floor (or every floor): no walls, doors or furniture. Stairs stay, so floors stay joined. */
  clear(i: number | 'all'): void {
    const r = this.resolved;
    const plan = this.plan();
    if (!r || !plan) return;
    const idx = i === 'all' ? [...Array(r.floors.length).keys()] : [i];
    while (plan.floors.length < r.floors.length) plan.floors.push(null);
    const [ox, oz] = r.origin;
    for (const j of idx) {
      const rf = r.floors[j];
      // Ladders keep the wall they lean on.
      const keep = rf.up
        .filter((s) => s.spec.kind === 'ladder')
        .map((s) => {
          const [x, z] = unck(step(ck(s.spec.x + ox, s.spec.z + oz), s.spec.dir));
          return [x - ox, z - oz] as [number, number];
        })
        .filter(([x, z]) => rf.walls.has(ck(x + ox, z + oz)));
      plan.floors[j] = { mode: 'custom', seed: rf.plan.seed, walls: keep, doors: [], arches: [], rooms: [], stairs: rf.plan.stairs.map((s) => ({ ...s })), bare: true };
    }
    plan.enabled = true;
    this.app.commit();
    this.app.rebuild();
    this.app.emit('interior');
  }

  /** New furniture, same rooms. */
  refurnish(i: number | 'all'): void {
    const r = this.resolved;
    if (!r) return;
    const idx = i === 'all' ? [...Array(r.floors.length).keys()] : [i];
    for (const j of idx) this.editFloorQuiet(j, (fp) => (fp.seed = Math.floor(Math.random() * 1e6)));
    this.app.commit();
    this.app.rebuild();
    this.app.emit('interior');
  }

  /** Let the generator choose room types for unlabelled rooms on a cleared floor. */
  autoFurnish(i: number): void {
    this.editFloor(i, (fp) => delete fp.bare);
  }

  private editFloorQuiet(i: number, fn: (fp: FloorPlan) => void): void {
    const plan = this.plan();
    const rf = this.resolved?.floors[i];
    if (!plan || !rf) return;
    while (plan.floors.length <= i) plan.floors.push(null);
    let fp = plan.floors[i];
    if (!fp || fp.mode === 'auto') {
      fp = JSON.parse(JSON.stringify(rf.plan)) as FloorPlan;
      fp.mode = 'custom';
      plan.floors[i] = fp;
    }
    fn(fp);
  }

  setDensity(d: Density): void {
    const plan = this.plan();
    if (!plan) return;
    plan.density = d;
    this.app.commit();
    this.app.emit('interior');
  }

  setEnabled(on: boolean): void {
    const plan = this.plan();
    if (!plan) return;
    plan.enabled = on;
    this.app.commit();
    this.app.emit('interior');
  }

  setRoomType(level: number, room: Room, type: RoomType | null): void {
    const r = this.resolved;
    const s = this.shape;
    if (!r || !s) return;
    const f = r.floors[level];
    // On a cleared floor "Automatic" means: let the generator name this room (only this one).
    let pick = type;
    if (!pick && f?.plan.bare) {
      const rooms = f.rooms.map((rm) => ({ ...rm, auto: rm.id === room.id }));
      autoTypes(rooms, buildingInfo(s), f.level, r.levels.length, Math.random, new Set());
      pick = rooms[room.id].type;
    }
    this.editFloor(level, (fp) => {
      const o = r.origin;
      // Labels in the room, or on a wall right next to it (they name the room beside them).
      const near = (c: string) => room.set.has(c) || SIDES4.some((d) => room.set.has(step(c, d)) && !f.roomOf.has(c));
      fp.rooms = fp.rooms.filter((l) => !near(ck(l.x + o[0], l.z + o[1])));
      const [lx, lz] = this.local(room.label[0], room.label[1]);
      if (pick) fp.rooms.push({ x: lx, z: lz, type: pick });
    });
  }

  // ---- room menu --------------------------------------------------------------------------------------

  private openMenu(anchor: HTMLElement, level: number, room: Room): void {
    this.closeMenu();
    const r = anchor.getBoundingClientRect();
    const menu = h(
      'div',
      { class: 'room-menu', style: `left:${Math.round(r.left + r.width / 2)}px;top:${Math.round(r.bottom + 6)}px` },
      h('div', { class: 'muted small' }, `${this.resolved?.levels[level]?.name ?? ''} · ${room.cells.length} blocks`),
      ROOM_TYPES.map((t) =>
        h(
          'button',
          {
            class: `room-opt${t.id === room.type ? ' active' : ''}`,
            title: t.hint,
            onclick: () => {
              this.closeMenu();
              this.setRoomType(level, room, t.id);
            },
          },
          h('span', { class: 'swatch', style: `background:${t.color}` }),
          t.label,
        ),
      ),
      h(
        'button',
        {
          class: 'room-opt',
          title: 'Let the generator choose',
          onclick: () => {
            this.closeMenu();
            this.setRoomType(level, room, null);
          },
        },
        h('span', { class: 'swatch auto' }),
        'Automatic',
      ),
    );
    menu.addEventListener('pointerdown', (e) => e.stopPropagation());
    document.body.appendChild(menu);
    // Keep it on screen.
    const mr = menu.getBoundingClientRect();
    if (mr.bottom > window.innerHeight - 8) menu.style.top = `${Math.max(8, r.top - mr.height - 6)}px`;
    if (mr.right > window.innerWidth - 8) menu.style.left = `${window.innerWidth - mr.width / 2 - 8}px`;
    this.menu = menu;
    setTimeout(() => window.addEventListener('pointerdown', this.outside, { once: true }), 0);
  }

  private outside = () => this.closeMenu();

  closeMenu(): void {
    this.menu?.remove();
    this.menu = null;
  }
}
