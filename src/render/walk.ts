import * as THREE from 'three';
import { boundsOfQuads } from '../core/collision';
import { type Input, Player, TICK, worldShapes } from '../core/player';
import { useBlock } from '../core/interact';
import { packKey, registry, type VoxelWorld } from '../core/voxels';
import { h } from '../ui/dom';
import type { View } from './view';

/** Minecraft's default mouse sensitivity (50%): 0.15° per pixel. */
const SENSITIVITY = 0.15;
const FOV = 70;

/**
 * First-person "walk around" mode with Minecraft's camera and physics: WASD, jump, sneak,
 * sprint (double-tap W or hold R), double-tap Space to fly. Click to capture the mouse;
 * Esc releases it, and Esc again (or M) goes back to building.
 */
export class WalkMode {
  active = false;
  readonly focus = new THREE.Vector3();
  private player: Player | null = null;
  private keys = new Set<string>();
  private acc = 0;
  private prev = new THREE.Vector3();
  private cur = new THREE.Vector3();
  private prevEye = 0;
  private saved: { pos: THREE.Vector3; target: THREE.Vector3; fov: number; near: number } | null = null;
  private lastW = -1;
  private sprintTap = false;
  private fov = FOV;
  private fovTarget = FOV;
  private bob = 0;
  private prevBob = 0;
  private prevWalk = 0;
  private hud: HTMLElement;
  private info: HTMLElement;
  private pause: HTMLElement;
  onExit: (() => void) | null = null;
  /** Blocks changed by right-clicking (doors), restored on exit so the build itself is unchanged. */
  private changed = new Map<number, [number, number, number, string]>();
  private changedWorld: VoxelWorld | null = null;

  constructor(private view: View) {
    this.info = h('div', { class: 'walk-info' });
    this.pause = h(
      'div',
      { class: 'walk-pause' },
      h('div', { class: 'walk-card' }, h('h2', null, 'Walk mode'), h('p', null, 'Click to look around'), h('button', { class: 'btn', onclick: (e: Event) => (e.stopPropagation(), this.exit()) }, 'Back to building (Esc)')),
    );
    this.pause.addEventListener('click', () => this.lock());
    this.hud = h(
      'div',
      { class: 'walk-hud' },
      h('div', { class: 'crosshair' }),
      this.info,
      h('div', { class: 'walk-keys' }, 'WASD move · Space jump · Space ×2 fly · Shift sneak / descend · Right-click doors · W ×2 or R sprint · Esc pause'),
      this.pause,
    );
    document.addEventListener('pointerlockchange', () => this.syncLock());
    document.addEventListener('mousemove', (e) => this.look(e));
    window.addEventListener('keydown', (e) => this.key(e, true), true);
    window.addEventListener('keyup', (e) => this.key(e, false), true);
    window.addEventListener('blur', () => this.keys.clear());
    view.canvas.addEventListener('mousedown', (e) => {
      if (this.active && this.locked && e.button === 2) this.use();
    });
  }

  /** Right-click: open or close the door, trapdoor or gate under the crosshair (within reach). */
  private use(): void {
    const v = this.view;
    const hit = v.raycastBlock(0, 0, 5);
    if (!hit || hit.ground) return;
    const world = v.getWorld();
    const changes = useBlock((x, y, z) => world.get(x, y, z), hit.x, hit.y, hit.z);
    if (!changes) return;
    if (this.changedWorld !== world) {
      this.changed.clear();
      this.changedWorld = world;
    }
    for (const [x, y, z] of changes) {
      const k = packKey(x, y, z);
      if (!this.changed.has(k)) this.changed.set(k, [x, y, z, world.get(x, y, z)!]);
    }
    v.setBlocksLive(changes);
  }

  private get locked(): boolean {
    return document.pointerLockElement === this.view.canvas;
  }

  enter(): void {
    if (this.active) return;
    const v = this.view;
    const fallback = (st: string) => {
      const bakery = v.bakeryOrNull;
      if (!bakery) return null;
      const baked = bakery.bakeId(registry.id(st));
      return baked.fullCube ? null : boundsOfQuads(baked.quads);
    };
    const get = (x: number, y: number, z: number) => v.getWorld().get(x, y, z);
    this.player = new Player(worldShapes(get, v.groundY, fallback), get);
    const p = this.player;
    // Start where the camera is looking, facing the same way.
    const dir = new THREE.Vector3();
    v.camera.getWorldDirection(dir);
    const spot = v.planePoint(0, 0, 0) ?? v.controls.target.clone();
    if (spot.distanceTo(v.camera.position) > 120) spot.copy(v.controls.target);
    p.placeAt(spot.x, 0, spot.z);
    p.yaw = (Math.atan2(-dir.x, dir.z) * 180) / Math.PI;
    p.pitch = 0;
    this.saved = { pos: v.camera.position.clone(), target: v.controls.target.clone(), fov: v.camera.fov, near: v.camera.near };
    v.controls.enabled = false;
    v.camera.near = 0.05;
    this.fov = this.fovTarget = FOV;
    this.cur.set(p.x, p.y, p.z);
    this.prev.copy(this.cur);
    this.prevEye = p.eye;
    this.bob = this.prevBob = 0;
    this.prevWalk = p.walkDist;
    this.acc = 0;
    this.keys.clear();
    v.keys.clear();
    this.active = true;
    document.body.classList.add('walking');
    v.container.appendChild(this.hud);
    this.syncLock();
    this.lock();
  }

  exit(): void {
    if (!this.active) return;
    this.active = false;
    const v = this.view;
    if (this.locked) document.exitPointerLock();
    // Put opened/closed doors back as they were in the build.
    if (this.changed.size && this.changedWorld === v.getWorld()) v.setBlocksLive([...this.changed.values()]);
    this.changed.clear();
    this.changedWorld = null;
    this.hud.remove();
    document.body.classList.remove('walking');
    if (this.saved) {
      v.camera.position.copy(this.saved.pos);
      v.controls.target.copy(this.saved.target);
      v.camera.fov = this.saved.fov;
      v.camera.near = this.saved.near;
      v.camera.updateProjectionMatrix();
    }
    v.camera.rotation.order = 'XYZ';
    v.controls.enabled = true;
    v.controls.update();
    this.player = null;
    this.onExit?.();
  }

  /** Put the player somewhere, facing a direction (Minecraft yaw), while walking. */
  placePlayer(x: number, y: number, z: number, yaw?: number): void {
    const p = this.player;
    if (!p) return;
    p.placeAt(x, y, z);
    if (yaw !== undefined) p.yaw = yaw;
    p.pitch = 0;
    this.cur.set(p.x, p.y, p.z);
    this.prev.copy(this.cur);
  }

  toggle(): void {
    if (this.active) this.exit();
    else this.enter();
  }

  private lock(): void {
    if (!this.active || this.locked) return;
    const req = this.view.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
    req?.catch?.(() => {});
  }

  private syncLock(): void {
    this.pause.style.display = this.active && !this.locked ? 'flex' : 'none';
    if (!this.locked) this.keys.clear();
  }

  private look(e: MouseEvent): void {
    if (!this.active || !this.locked || !this.player) return;
    // Some browsers report one huge jump right after the pointer is locked.
    if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
    // Some browsers report one huge jump right after the pointer is locked.
    if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
    const p = this.player;
    p.yaw += e.movementX * SENSITIVITY;
    p.pitch = Math.max(-90, Math.min(90, p.pitch + e.movementY * SENSITIVITY));
  }

  private key(e: KeyboardEvent, down: boolean): void {
    if (!this.active) return;
    const k = e.code;
    if (down && (k === 'KeyM' || (k === 'Escape' && !this.locked))) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.exit();
      return;
    }
    // Swallow everything else so building shortcuts don't fire while walking.
    e.stopImmediatePropagation();
    if (['Space', 'Tab', 'ShiftLeft', 'ShiftRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(k) || e.ctrlKey) e.preventDefault();
    if (!this.locked) return;
    if (down) {
      if (k === 'KeyW' && !e.repeat) {
        const now = performance.now();
        if (now - this.lastW < 300) this.sprintTap = true;
        this.lastW = now;
      }
      this.keys.add(k);
    } else {
      this.keys.delete(k);
      if (k === 'KeyW') this.sprintTap = false;
    }
  }

  private input(): Input {
    const k = this.keys;
    return {
      forward: (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0),
      // Minecraft's strafe is positive to the left.
      strafe: (k.has('KeyA') ? 1 : 0) - (k.has('KeyD') ? 1 : 0),
      jump: k.has('Space'),
      sneak: k.has('ShiftLeft') || k.has('ShiftRight'),
      sprint: this.sprintTap || k.has('KeyR'),
    };
  }

  /** Advance the simulation and place the camera (called every rendered frame). */
  frame(dt: number): void {
    const p = this.player;
    if (!p) return;
    this.acc += dt;
    let steps = 0;
    while (this.acc >= TICK && steps < 5) {
      this.acc -= TICK;
      steps++;
      this.prev.copy(this.cur);
      this.prevEye = p.eye;
      this.prevBob = this.bob;
      this.prevWalk = p.walkDist;
      const before = [p.x, p.z];
      p.tick(this.input());
      this.cur.set(p.x, p.y, p.z);
      // View bobbing follows how fast you walk on the ground (GameRenderer.bobView).
      const speed = Math.min(0.1, Math.hypot(p.x - before[0], p.z - before[1]));
      this.bob += ((p.onGround && !p.flying ? speed : 0) - this.bob) * 0.4;
      // Field of view widens when sprinting or flying.
      this.fovTarget = FOV * (p.sprinting ? 1.15 : 1) * (p.flying ? 1.1 : 1);
      this.fov += (this.fovTarget - this.fov) * 0.5;
    }
    if (steps === 5) this.acc = 0;
    const a = this.acc / TICK;
    const pos = new THREE.Vector3().lerpVectors(this.prev, this.cur, a);
    const eye = this.prevEye + (p.eye - this.prevEye) * a;
    this.focus.copy(pos);

    const cam = this.view.camera;
    const yaw = (p.yaw * Math.PI) / 180;
    const pitch = (p.pitch * Math.PI) / 180;
    cam.position.set(pos.x, pos.y + eye, pos.z);
    cam.rotation.order = 'YXZ';
    // Three.js cameras look down -z; Minecraft's yaw 0 looks south (+z).
    cam.rotation.set(-pitch, Math.PI - yaw, 0);
    const bob = this.prevBob + (this.bob - this.prevBob) * a;
    if (bob > 1e-4) {
      const g = (this.prevWalk + (p.walkDist - this.prevWalk) * a) * Math.PI;
      cam.translateX(Math.sin(g) * bob * 0.5);
      cam.translateY(-Math.abs(Math.cos(g) * bob));
      cam.rotateZ(((Math.sin(g) * bob * 3) * Math.PI) / 180);
      cam.rotateX((-(Math.abs(Math.cos(g - 0.2) * bob) * 5) * Math.PI) / 180);
    }
    if (Math.abs(cam.fov - this.fov) > 0.01) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
    const mode = p.flying ? 'Flying' : p.inWater ? 'Swimming' : p.sneaking ? 'Sneaking' : p.sprinting ? 'Sprinting' : 'Walking';
    const text = `${mode} · ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}`;
    if (this.info.textContent !== text) this.info.textContent = text;
  }
}
