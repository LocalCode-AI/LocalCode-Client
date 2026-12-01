import { describe, expect, it } from "vitest";
import { flakeCount, makeWorld, PILE_MAX, pileTotal, setLedge, shake, step, whirl, type World } from "./snowfall";

/** A repeatable random source. */
function seeded(seed = 7) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

function run(world: World, seconds: number, rand = seeded()) {
  for (let t = 0; t < seconds; t += 1 / 60) step(world, 1 / 60, t, rand);
}

describe("the Winter theme's snow", () => {
  it("scales with the window and halves where the CPU draws everything", () => {
    expect(flakeCount(1280, 800)).toBe(51);
    expect(flakeCount(1280, 800, true)).toBe(26);
    expect(flakeCount(4000, 3000)).toBe(90);
  });

  it("falls, and stays on screen by coming back at the top", () => {
    const rand = seeded();
    const world = makeWorld(800, 600, 40, rand);
    run(world, 30, rand);
    expect(world.flakes).toHaveLength(40);
    for (const f of world.flakes) {
      expect(f.y).toBeLessThan(610);
      expect(f.x).toBeGreaterThan(-10);
      expect(f.x).toBeLessThan(810);
    }
  });

  it("makes room for the pointer", () => {
    const rand = seeded();
    const world = makeWorld(800, 600, 0, rand);
    world.flakes.push({ x: 410, y: 300, r: 2, vx: 0, vy: 20, fall: 20, phase: 0, alpha: 1 });
    world.pointer = { x: 400, y: 300, vx: 0, vy: 0 };
    run(world, 0.3, rand);
    expect(world.flakes[0].x).toBeGreaterThan(430);
  });

  it("settles on the message box, never piles higher than PILE_MAX, and shakes off when you type", () => {
    const rand = seeded(3);
    const world = makeWorld(800, 600, 90, rand);
    setLedge(world, { x: 100, y: 500, w: 600 });
    run(world, 60, rand);
    const settled = pileTotal(world);
    expect(settled).toBeGreaterThan(0);
    expect(Math.max(...world.pile)).toBeLessThanOrEqual(PILE_MAX);
    shake(world, 0.18, rand);
    expect(pileTotal(world)).toBeCloseTo(settled * 0.82, 0);
    // Sending blows it all away, as flakes that fly off and are gone after a moment.
    shake(world, 1, rand);
    expect(pileTotal(world)).toBe(0);
    expect(world.flakes.some((f) => f.life !== undefined)).toBe(true);
    run(world, 3, rand);
    expect(world.flakes.every((f) => f.life === undefined)).toBe(true);
  });

  it("whirls a few flakes up where you click", () => {
    const world = makeWorld(800, 600, 0, seeded());
    whirl(world, 200, 200, seeded());
    expect(world.flakes).toHaveLength(10);
  });
});
