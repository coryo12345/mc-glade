// A Minecraft-style player: the same tick rate, speeds, gravity, jump, step-up, sneaking,
// swimming, ladders and creative flight as Java Edition (values from LivingEntity/Player).
// Pure logic over a block lookup, so it can be tested without rendering.

import { type Box, collisionBoxes, isClimbable, isLiquid } from './collision';

export const TICK = 1 / 20;
const WIDTH = 0.6;
const HEIGHT = 1.8;
const SNEAK_HEIGHT = 1.5;
export const EYE = 1.62;
export const SNEAK_EYE = 1.27;
const STEP = 0.6;
const GRAVITY = 0.08;
const JUMP = 0.42;
const WALK = 0.1;
const SPRINT = 0.13;
const FLY = 0.05;
/** Ticks between space presses that count as a double tap (toggles flight). */
const DOUBLE_TAP = 7;

export interface Input {
  forward: number;
  strafe: number;
  jump: boolean;
  sneak: boolean;
  sprint: boolean;
}

/** Collision boxes for the block at a cell, in world coordinates. */
export type ShapeAt = (x: number, y: number, z: number) => Box[];

interface AABB {
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
}

export class Player {
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  /** Degrees, Minecraft-style: yaw 0 looks south (+z), 90 west; pitch +90 looks down. */
  yaw = 0;
  pitch = 0;
  onGround = false;
  flying = false;
  sprinting = false;
  sneaking = false;
  inWater = false;
  horizontalCollision = false;
  /** Horizontal distance walked (for view bobbing). */
  walkDist = 0;
  private jumpDelay = 0;
  private lastJumpTap = -100;
  private wasJump = false;
  private ticks = 0;

  constructor(
    private shapeAt: ShapeAt,
    private stateAt: (x: number, y: number, z: number) => string | undefined,
  ) {}

  get height(): number {
    return this.sneaking && !this.flying ? SNEAK_HEIGHT : HEIGHT;
  }

  get eye(): number {
    return this.sneaking && !this.flying ? SNEAK_EYE : EYE;
  }

  private box(x = this.x, y = this.y, z = this.z, h = this.height): AABB {
    return { x0: x - WIDTH / 2, y0: y, z0: z - WIDTH / 2, x1: x + WIDTH / 2, y1: y + h, z1: z + WIDTH / 2 };
  }

  /** All block boxes touching the region. */
  private boxesIn(r: AABB): AABB[] {
    const out: AABB[] = [];
    // Fences and walls stand 1.5 tall, so look one block lower too.
    for (let x = Math.floor(r.x0); x <= Math.floor(r.x1); x++) {
      for (let y = Math.floor(r.y0) - 1; y <= Math.floor(r.y1); y++) {
        for (let z = Math.floor(r.z0); z <= Math.floor(r.z1); z++) {
          for (const b of this.shapeAt(x, y, z)) {
            const a = { x0: x + b[0], y0: y + b[1], z0: z + b[2], x1: x + b[3], y1: y + b[4], z1: z + b[5] };
            if (a.x1 > r.x0 && a.x0 < r.x1 && a.y1 > r.y0 && a.y0 < r.y1 && a.z1 > r.z0 && a.z0 < r.z1) out.push(a);
          }
        }
      }
    }
    return out;
  }

  /** Whether the player box at a position overlaps any block. */
  collides(x = this.x, y = this.y, z = this.z, h = this.height): boolean {
    const b = this.box(x, y, z, h);
    const e = 1e-7;
    return this.boxesIn({ x0: b.x0 + e, y0: b.y0 + e, z0: b.z0 + e, x1: b.x1 - e, y1: b.y1 - e, z1: b.z1 - e }).length > 0;
  }

  /** Clip a movement along one axis against boxes (Minecraft's VoxelShape.collide). */
  private static clip(axis: 0 | 1 | 2, d: number, me: AABB, boxes: AABB[]): number {
    const lo = ['x0', 'y0', 'z0'] as const;
    const hi = ['x1', 'y1', 'z1'] as const;
    const e = 1e-7;
    for (const b of boxes) {
      // Must overlap on the other two axes.
      let overlap = true;
      for (const o of [0, 1, 2] as const) {
        if (o === axis) continue;
        if (b[hi[o]] <= me[lo[o]] + e || b[lo[o]] >= me[hi[o]] - e) overlap = false;
      }
      if (!overlap) continue;
      if (d > 0 && b[lo[axis]] >= me[hi[axis]] - e) d = Math.min(d, b[lo[axis]] - me[hi[axis]]);
      else if (d < 0 && b[hi[axis]] <= me[lo[axis]] + e) d = Math.max(d, b[hi[axis]] - me[lo[axis]]);
    }
    return d;
  }

  /** Collide a movement against the world: y first, then the larger horizontal axis. */
  private collide(dx: number, dy: number, dz: number, from: AABB): [number, number, number] {
    const sweep: AABB = {
      x0: Math.min(from.x0, from.x0 + dx),
      y0: Math.min(from.y0, from.y0 + dy),
      z0: Math.min(from.z0, from.z0 + dz),
      x1: Math.max(from.x1, from.x1 + dx),
      y1: Math.max(from.y1, from.y1 + dy),
      z1: Math.max(from.z1, from.z1 + dz),
    };
    const boxes = this.boxesIn(sweep);
    const me = { ...from };
    const shift = (axis: 0 | 1 | 2, d: number) => {
      if (axis === 0) (me.x0 += d), (me.x1 += d);
      else if (axis === 1) (me.y0 += d), (me.y1 += d);
      else (me.z0 += d), (me.z1 += d);
    };
    dy = Player.clip(1, dy, me, boxes);
    shift(1, dy);
    const xFirst = Math.abs(dx) >= Math.abs(dz);
    if (xFirst) {
      dx = Player.clip(0, dx, me, boxes);
      shift(0, dx);
      dz = Player.clip(2, dz, me, boxes);
    } else {
      dz = Player.clip(2, dz, me, boxes);
      shift(2, dz);
      dx = Player.clip(0, dx, me, boxes);
    }
    return [dx, dy, dz];
  }

  /** Move with collisions and stepping up (Entity.move). */
  private move(dx: number, dy: number, dz: number): void {
    // Sneaking on the ground: don't walk off edges.
    if (this.sneaking && !this.flying && this.onGround && dy <= 0) [dx, dz] = this.backOffEdge(dx, dz);
    const start = this.box();
    let [mx, my, mz] = this.collide(dx, dy, dz, start);
    const hitX = mx !== dx;
    const hitZ = mz !== dz;
    const landing = this.onGround || (my !== dy && dy < 0);
    if (landing && (hitX || hitZ)) {
      // Try stepping up: rise, move, settle back down.
      const [ux, uy, uz] = this.collide(dx, STEP, dz, start);
      const sy = this.collide(0, STEP, 0, start)[1];
      const up = { ...start, y0: start.y0 + sy, y1: start.y1 + sy };
      const [hx, , hz] = this.collide(dx, 0, dz, up);
      const options: [number, number, number][] = [
        [ux, uy, uz],
        [hx, sy, hz],
      ];
      for (const [ox, oy, oz] of options) {
        const settle = this.collide(0, -oy + Math.min(0, dy), 0, { ...start, x0: start.x0 + ox, x1: start.x1 + ox, y0: start.y0 + oy, y1: start.y1 + oy, z0: start.z0 + oz, z1: start.z1 + oz })[1];
        const fy = oy + settle;
        if (ox * ox + oz * oz > mx * mx + mz * mz + 1e-9) [mx, my, mz] = [ox, fy, oz];
      }
    }
    this.horizontalCollision = Math.abs(mx - dx) > 1e-9 || Math.abs(mz - dz) > 1e-9;
    const vertical = Math.abs(my - dy) > 1e-9;
    this.onGround = vertical && dy < 0;
    this.x += mx;
    this.y += my;
    this.z += mz;
    if (Math.abs(mx - dx) > 1e-9) this.vx = 0;
    if (Math.abs(mz - dz) > 1e-9) this.vz = 0;
    if (vertical) this.vy = 0;
    if (this.onGround || !this.flying) this.walkDist += Math.hypot(mx, mz) * 0.6;
  }

  /** Player.maybeBackOffFromEdge: shrink the movement so there's still floor under the player. */
  private backOffEdge(dx: number, dz: number): [number, number] {
    const floorUnder = (ox: number, oz: number) => {
      const b = this.box(this.x + ox, this.y - STEP, this.z + oz);
      const e = 1e-7;
      return this.boxesIn({ ...b, x0: b.x0 + e, x1: b.x1 - e, z0: b.z0 + e, z1: b.z1 - e, y1: this.y }).length > 0;
    };
    const s = 0.05;
    while (dx !== 0 && !floorUnder(dx, 0)) dx = Math.abs(dx) < s ? 0 : dx - Math.sign(dx) * s;
    while (dz !== 0 && !floorUnder(0, dz)) dz = Math.abs(dz) < s ? 0 : dz - Math.sign(dz) * s;
    while (dx !== 0 && dz !== 0 && !floorUnder(dx, dz)) {
      dx = Math.abs(dx) < s ? 0 : dx - Math.sign(dx) * s;
      dz = Math.abs(dz) < s ? 0 : dz - Math.sign(dz) * s;
    }
    return [dx, dz];
  }

  private touching(test: (s: string) => boolean, y0: number, y1: number): boolean {
    const b = this.box();
    for (let x = Math.floor(b.x0 + 0.001); x <= Math.floor(b.x1 - 0.001); x++) {
      for (let y = Math.floor(this.y + y0); y <= Math.floor(this.y + y1); y++) {
        for (let z = Math.floor(b.z0 + 0.001); z <= Math.floor(b.z1 - 0.001); z++) {
          const s = this.stateAt(x, y, z);
          if (s && test(s)) return true;
        }
      }
    }
    return false;
  }

  /** Add input acceleration relative to the view (Entity.moveRelative). */
  private accelerate(speed: number, strafe: number, forward: number): void {
    let len = strafe * strafe + forward * forward;
    if (len < 1e-7) return;
    len = Math.sqrt(len);
    const k = speed / Math.max(1, len);
    const s = strafe * k;
    const f = forward * k;
    const r = (this.yaw * Math.PI) / 180;
    const sin = Math.sin(r);
    const cos = Math.cos(r);
    this.vx += s * cos - f * sin;
    this.vz += f * cos + s * sin;
  }

  /** One game tick (1/20 s). */
  tick(input: Input): void {
    this.ticks++;
    // Double-tap space toggles flight.
    if (input.jump && !this.wasJump) {
      if (this.ticks - this.lastJumpTap <= DOUBLE_TAP) {
        this.flying = !this.flying;
        this.lastJumpTap = -100;
        if (this.flying) this.vy = Math.max(this.vy, 0);
      } else this.lastJumpTap = this.ticks;
    }
    this.wasJump = input.jump;

    this.sneaking = input.sneak && !this.flying;
    // Standing up needs headroom.
    if (!input.sneak && !this.flying && this.collides(this.x, this.y, this.z, HEIGHT)) this.sneaking = true;
    let forward = input.forward * 0.98;
    let strafe = input.strafe * 0.98;
    if (this.sneaking) {
      forward *= 0.3;
      strafe *= 0.3;
    }
    if (input.sprint && input.forward > 0 && !this.sneaking) this.sprinting = true;
    if (input.forward <= 0 || this.sneaking || (this.horizontalCollision && !this.flying)) this.sprinting = false;

    this.inWater = this.touching(isLiquid, 0.1, 0.6);
    const feet = this.stateAt(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z));
    const climbing = !this.flying && !!feet && isClimbable(feet);

    if (this.jumpDelay > 0) this.jumpDelay--;
    if (!input.jump) this.jumpDelay = 0;

    if (this.flying) {
      if (input.sneak) this.vy -= FLY * 3;
      if (input.jump) this.vy += FLY * 3;
      const vy = this.vy;
      this.accelerate(this.sprinting ? FLY * 2 : FLY, strafe, forward);
      this.move(this.vx, this.vy, this.vz);
      this.vx *= 0.91;
      this.vz *= 0.91;
      this.vy = vy * 0.6;
      // Landing ends flight, like creative mode.
      if (this.onGround) this.flying = false;
      return;
    }

    if (this.inWater) {
      if (input.jump) this.vy += 0.04;
      this.accelerate(0.02, strafe, forward);
      this.move(this.vx, this.vy, this.vz);
      this.vx *= 0.8;
      this.vz *= 0.8;
      this.vy = this.vy * 0.8 - 0.02;
      // Climb out onto a ledge.
      if (this.horizontalCollision && !this.collides(this.x + this.vx, this.y + this.vy + 0.6, this.z + this.vz)) this.vy = 0.3;
      return;
    }

    if (input.jump && this.onGround && this.jumpDelay === 0) {
      this.vy = JUMP;
      if (this.sprinting) {
        const r = (this.yaw * Math.PI) / 180;
        this.vx -= Math.sin(r) * 0.2;
        this.vz += Math.cos(r) * 0.2;
      }
      this.jumpDelay = 10;
    }

    const friction = this.onGround ? 0.6 : 1;
    const accel = this.onGround ? (this.sprinting ? SPRINT : WALK) * (0.216 / friction ** 3) : this.sprinting ? 0.026 : 0.02;
    this.accelerate(accel, strafe, forward);
    if (climbing) {
      this.vx = Math.max(-0.15, Math.min(0.15, this.vx));
      this.vz = Math.max(-0.15, Math.min(0.15, this.vz));
      this.vy = Math.max(this.vy, -0.15);
      if (this.vy < 0 && input.sneak) this.vy = 0;
    }
    this.move(this.vx, this.vy, this.vz);
    if (climbing && (this.horizontalCollision || input.jump)) this.vy = 0.2;
    this.vy = (this.vy - GRAVITY) * 0.98;
    const drag = friction * 0.91;
    this.vx *= drag;
    this.vz *= drag;
    if (Math.abs(this.vx) < 0.003) this.vx = 0;
    if (Math.abs(this.vz) < 0.003) this.vz = 0;
  }

  /** Put the player at (x, z), standing on the first floor at or above y that fits them. */
  placeAt(x: number, y: number, z: number): void {
    this.x = x;
    this.z = z;
    this.y = y;
    for (let i = 0; i < 400 && this.collides(); i++) this.y = Math.floor(this.y) + 1;
    // Drop onto whatever is below.
    for (let i = 0; i < 400 && !this.collides(this.x, this.y - 0.05, this.z); i++) this.y -= 0.05;
    this.vx = this.vy = this.vz = 0;
  }
}

/**
 * Collision lookup for a world: blocks' shapes, plus solid ground below y = 0 (its surface at
 * `groundTop`) wherever there's no block.
 */
export function worldShapes(getState: (x: number, y: number, z: number) => string | undefined, groundTop = 0, fallback?: (state: string) => Box[] | null): ShapeAt {
  const cache = new Map<string, Box[]>();
  const full: Box[] = [[0, 0, 0, 1, 1, 1]];
  const top: Box[] = [[0, 0, 0, 1, 1 + groundTop, 1]];
  return (x, y, z) => {
    const s = getState(x, y, z);
    if (s === undefined) return y < -1 ? full : y === -1 ? top : [];
    let boxes = cache.get(s);
    if (!boxes) {
      boxes = collisionBoxes(s, fallback);
      cache.set(s, boxes);
    }
    return boxes;
  };
}
