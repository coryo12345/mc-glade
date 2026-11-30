import { describe, expect, it } from 'vitest';
import { collisionBoxes } from '../src/core/collision';
import { type Input, Player, worldShapes } from '../src/core/player';
import { VoxelWorld } from '../src/core/voxels';

const idle: Input = { forward: 0, strafe: 0, jump: false, sneak: false, sprint: false };

function make(world: VoxelWorld) {
  const get = (x: number, y: number, z: number) => world.get(x, y, z);
  return new Player(worldShapes(get, 0), get);
}

const run = (p: Player, input: Partial<Input>, ticks: number) => {
  for (let i = 0; i < ticks; i++) p.tick({ ...idle, ...input });
};

describe('collision shapes', () => {
  it('follows Minecraft for common blocks', () => {
    expect(collisionBoxes('minecraft:stone')).toEqual([[0, 0, 0, 1, 1, 1]]);
    expect(collisionBoxes('minecraft:oak_slab[type=top]')).toEqual([[0, 0.5, 0, 1, 1, 1]]);
    expect(collisionBoxes('minecraft:poppy')).toEqual([]);
    expect(collisionBoxes('minecraft:torch')).toEqual([]);
    expect(collisionBoxes('minecraft:oak_fence[east=false,north=false,south=false,west=false]')[0][4]).toBe(1.5);
    // Straight stairs facing north: bottom slab + the north half on top.
    const st = collisionBoxes('minecraft:oak_stairs[facing=north,half=bottom,shape=straight]');
    expect(st).toHaveLength(3);
    expect(st.slice(1).every((b) => b[2] === 0 && b[1] === 0.5)).toBe(true);
    expect(collisionBoxes('minecraft:oak_stairs[facing=north,half=bottom,shape=outer_left]')).toEqual([[0, 0, 0, 1, 0.5, 1], [0, 0.5, 0, 0.5, 1, 0.5]]);
    expect(collisionBoxes('minecraft:oak_stairs[facing=north,half=bottom,shape=inner_left]')).toHaveLength(4);
    // Closed door facing east is a plate on its west side; opened, it swings to the side.
    expect(collisionBoxes('minecraft:oak_door[facing=east,half=lower,hinge=left,open=false,powered=false]')[0][3]).toBeCloseTo(3 / 16);
    expect(collisionBoxes('minecraft:oak_door[facing=east,half=lower,hinge=left,open=true,powered=false]')[0][5]).toBeCloseTo(3 / 16);
    expect(collisionBoxes('minecraft:oak_trapdoor[facing=north,half=bottom,open=false]')[0][4]).toBeCloseTo(3 / 16);
    expect(collisionBoxes('minecraft:oak_fence_gate[facing=north,open=true]')).toEqual([]);
  });
});

describe('player physics', () => {
  it('stands on the ground and walks at Minecraft speed', () => {
    const p = make(new VoxelWorld());
    p.placeAt(0.5, 0, 0.5);
    run(p, {}, 5);
    expect(p.y).toBeCloseTo(0, 5);
    expect(p.onGround).toBe(true);
    const z0 = p.z;
    run(p, { forward: 1 }, 40);
    const z1 = p.z;
    run(p, { forward: 1 }, 20);
    // 4.317 blocks/s walking, facing south (+z).
    expect(p.z - z1).toBeCloseTo(4.317, 1);
    expect(z1).toBeGreaterThan(z0);
    run(p, { forward: 1, sprint: true }, 40);
    const z2 = p.z;
    run(p, { forward: 1, sprint: true }, 20);
    expect(p.z - z2).toBeCloseTo(5.612, 1);
  });

  it('jumps about 1.25 blocks', () => {
    const p = make(new VoxelWorld());
    p.placeAt(0.5, 0, 0.5);
    run(p, {}, 2);
    let top = 0;
    p.tick({ ...idle, jump: true });
    for (let i = 0; i < 20; i++) {
      p.tick(idle);
      top = Math.max(top, p.y);
    }
    expect(top).toBeGreaterThan(1.2);
    expect(top).toBeLessThan(1.3);
    expect(p.y).toBeCloseTo(0, 5);
  });

  it('is stopped by walls, steps onto slabs and jumps onto blocks', () => {
    const w = new VoxelWorld();
    for (let y = 0; y < 3; y++) w.set(0, y, 3, 'minecraft:stone');
    const p = make(w);
    p.placeAt(0.5, 0, 0.5);
    run(p, { forward: 1 }, 40);
    expect(p.z).toBeCloseTo(3 - 0.3, 5);

    const w2 = new VoxelWorld();
    for (let z = 3; z < 6; z++) w2.set(0, 0, z, 'minecraft:oak_slab[type=bottom]');
    for (let z = 6; z < 12; z++) w2.set(0, 0, z, 'minecraft:stone');
    for (let z = 9; z < 12; z++) w2.set(0, 1, z, 'minecraft:stone');
    const q = make(w2);
    q.placeAt(0.5, 0, 0.5);
    run(q, { forward: 1 }, 14);
    expect(q.y).toBeCloseTo(0.5, 5);
    // Half a block more steps up without jumping…
    run(q, { forward: 1 }, 20);
    expect(q.y).toBeCloseTo(1, 5);
    // …a full block needs a jump.
    run(q, { forward: 1 }, 20);
    expect(q.y).toBeCloseTo(1, 5);
    run(q, { forward: 1, jump: true }, 12);
    run(q, {}, 20);
    expect(q.y).toBeCloseTo(2, 5);
  });

  it('can not jump over a fence', () => {
    const w = new VoxelWorld();
    for (let x = -3; x <= 3; x++) w.set(x, 0, 3, 'minecraft:oak_fence[east=true,north=false,south=false,west=true]');
    const p = make(w);
    p.placeAt(0.5, 0, 0.5);
    run(p, { forward: 1, jump: true }, 60);
    expect(p.z).toBeLessThan(3.5);
  });

  it('double-tapping space toggles flight; landing ends it', () => {
    const p = make(new VoxelWorld());
    p.placeAt(0.5, 0, 0.5);
    run(p, {}, 2);
    p.tick({ ...idle, jump: true });
    p.tick(idle);
    p.tick({ ...idle, jump: true });
    expect(p.flying).toBe(true);
    run(p, { jump: true }, 20);
    const y = p.y;
    expect(y).toBeGreaterThan(5);
    // Coasts a little, then hovers.
    run(p, {}, 40);
    expect(Math.abs(p.y - y)).toBeLessThan(1);
    const hover = p.y;
    run(p, {}, 20);
    expect(p.y).toBeCloseTo(hover, 3);
    expect(p.flying).toBe(true);
    run(p, { sneak: true }, 60);
    expect(p.flying).toBe(false);
    expect(p.y).toBeCloseTo(0, 5);
  });

  it("sneaking doesn't walk off edges", () => {
    const w = new VoxelWorld();
    for (let z = 0; z < 3; z++) w.set(0, 0, z, 'minecraft:stone');
    const p = make(w);
    p.placeAt(0.5, 1, 0.5);
    run(p, {}, 5);
    run(p, { forward: 1, sneak: true }, 80);
    expect(p.y).toBeCloseTo(1, 5);
    expect(p.z).toBeLessThan(3.31);
  });
});
