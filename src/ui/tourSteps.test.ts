import { describe, expect, it } from "vitest";
import {
  closedHole, FEATHER, holeAround, MARGIN, PAD, placeCard, RADIUS, RING_PIECES, ringTransforms, shadeTransforms, SHADE_PIECES,
  splitScrim, TOUR_STEPS, type Box,
} from "./tourSteps";

const WIN = { width: 1280, height: 800 };
const NARROW = { width: 760, height: 700 };
const CARD = { width: 320, height: 180 };

/** translate(x, y) scale(sx, sy) back to numbers. */
function parse(t: string) {
  const m = /^translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+), ([\d.]+)\)$/.exec(t);
  if (!m) throw new Error(`not a piece transform: ${t}`);
  const [x, y, sx, sy] = m.slice(1).map(Number);
  return { x, y, sx, sy };
}

describe("tour steps", () => {
  it("walks from the welcome to Settings, one step per part of the window", () => {
    expect(TOUR_STEPS.map((s) => s.id)).toEqual(["welcome", "areas", "new-chat", "composer", "permissions", "agents", "settings"]);
    // The welcome and the permission card stand in the middle: no real card is opened.
    expect(TOUR_STEPS[0].target).toBeUndefined();
    expect(TOUR_STEPS.find((s) => s.id === "permissions")?.target).toBeUndefined();
  });

  it("speaks in short sentences without dashes, and says where the tour waits afterwards", () => {
    for (const s of TOUR_STEPS) {
      expect(`${s.title} ${s.body}`).not.toMatch(/[\u2013\u2014]/);
      expect(s.title.split(" ").length).toBeLessThanOrEqual(5);
      expect(s.body.split(/[.!?](\s|$)/).filter((x) => x && x.trim()).length).toBeLessThanOrEqual(2);
    }
    expect(TOUR_STEPS.at(-1)!.body).toContain("Show the tour");
    expect(TOUR_STEPS.find((s) => s.id === "composer")?.keys?.map(([k]) => k)).toEqual(["/", "@", "Enter"]);
  });
});

describe("the light", () => {
  it("frames its target with a little room, inside the window", () => {
    const h = holeAround({ left: 10, top: 60, width: 220, height: 30 }, WIN);
    expect(h).toEqual({ left: 10 - PAD, top: 60 - PAD, width: 220 + 2 * PAD, height: 30 + 2 * PAD });
    const edge = holeAround({ left: -20, top: -20, width: 50, height: 50 }, WIN);
    expect(edge.left).toBeGreaterThanOrEqual(0);
    expect(edge.top).toBeGreaterThanOrEqual(0);
  });

  it("is never smaller than its two rounded corners", () => {
    const h = holeAround({ left: 100, top: 100, width: 2, height: 2 }, WIN);
    expect(h.width).toBeGreaterThanOrEqual(2 * RADIUS);
    expect(h.height).toBeGreaterThanOrEqual(2 * RADIUS);
  });

  it("closes in the middle, small enough for a centred card to cover it with its soft edge", () => {
    for (const w of [WIN, NARROW]) {
      const h = closedHole(w);
      const card = placeCard(null, CARD, w);
      expect(h.left - FEATHER).toBeGreaterThanOrEqual(card.left);
      expect(h.top - FEATHER).toBeGreaterThanOrEqual(card.top);
      expect(h.left + h.width + FEATHER).toBeLessThanOrEqual(card.left + CARD.width);
      expect(h.top + h.height + FEATHER).toBeLessThanOrEqual(card.top + CARD.height);
    }
  });
});

describe("the dim's pieces", () => {
  const hole: Box = { left: 300, top: 200, width: 400, height: 120 };

  it("moves every piece by one and the same list of transform functions, so each state blends into the next", () => {
    const shade = shadeTransforms(hole, WIN);
    const ring = ringTransforms(hole);
    expect(Object.keys(shade).sort()).toEqual([...SHADE_PIECES].sort());
    expect(Object.keys(ring).sort()).toEqual([...RING_PIECES].sort());
    for (const t of [...Object.values(shade), ...Object.values(ring)]) expect(() => parse(t)).not.toThrow();
  });

  it("never scales a piece to nothing (a flat matrix cannot be blended and would jump)", () => {
    const corner = { left: 2, top: 2, width: 40, height: 40 };
    for (const t of Object.values(shadeTransforms(corner, WIN))) {
      const p = parse(t);
      expect(p.sx).toBeGreaterThan(0);
      expect(p.sy).toBeGreaterThan(0);
    }
  });

  it("leaves the light clear and covers the window everywhere else", () => {
    const shade = shadeTransforms(hole, WIN);
    const S = RADIUS + FEATHER;
    // Each piece as a box (the corners are S x S, the bands F thick, the rest 1 x 1 stretched).
    const size: Record<string, [number, number]> = {
      "c-tl": [S, S], "c-tr": [S, S], "c-bl": [S, S], "c-br": [S, S], "b-t": [1, FEATHER], "b-b": [1, FEATHER], "b-l": [FEATHER, 1], "b-r": [FEATHER, 1],
    };
    const boxes = Object.entries(shade).filter(([k]) => k !== "plug").map(([k, t]) => {
      const p = parse(t);
      const [w, h] = size[k] ?? [1, 1];
      return { k, x0: p.x, y0: p.y, x1: p.x + w * p.sx, y1: p.y + h * p.sy };
    });
    const covered = (x: number, y: number) => boxes.some((b) => x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1);
    // Points well inside the light (away from its rounded corners) are under no piece.
    for (const [x, y] of [[hole.left + 30, hole.top + 30], [hole.left + hole.width / 2, hole.top + hole.height / 2], [hole.left + hole.width - 30, hole.top + hole.height - 30]]) {
      expect(covered(x, y), `${x},${y}`).toBe(false);
    }
    // Every point outside the light and its soft edge is under one.
    for (let x = 0; x < WIN.width; x += 37) {
      for (let y = 0; y < WIN.height; y += 29) {
        const inside = x >= hole.left - FEATHER && x < hole.left + hole.width + FEATHER && y >= hole.top - FEATHER && y < hole.top + hole.height + FEATHER;
        if (!inside) expect(covered(x, y), `${x},${y}`).toBe(true);
      }
    }
  });
});

describe("the card", () => {
  it("stands right of a target in the sidebar, level with it", () => {
    const hole = { left: 6, top: 60, width: 236, height: 42 };
    const at = placeCard(hole, CARD, WIN);
    expect(at.left).toBeGreaterThan(hole.left + hole.width);
    expect(at.top).toBeGreaterThanOrEqual(MARGIN);
  });

  it("fits beside the sidebar in a narrow window too", () => {
    const hole = { left: 6, top: 60, width: 236, height: 42 };
    const at = placeCard(hole, CARD, NARROW);
    expect(at.left + CARD.width).toBeLessThanOrEqual(NARROW.width - MARGIN);
  });

  it("goes under a wide target in the middle (the composer of a new chat)", () => {
    const hole = { left: 390, top: 396, width: 748, height: 98 };
    const at = placeCard(hole, CARD, WIN);
    expect(at.top).toBeGreaterThan(hole.top + hole.height);
    expect(at.left + CARD.width / 2).toBeCloseTo(hole.left + hole.width / 2, -1);
  });

  it("goes above a wide target at the bottom (the composer)", () => {
    const hole = { left: 300, top: 640, width: 900, height: 130 };
    const at = placeCard(hole, CARD, WIN);
    expect(at.top + CARD.height).toBeLessThanOrEqual(hole.top);
    expect(at.left).toBeGreaterThanOrEqual(MARGIN);
    expect(at.left + CARD.width).toBeLessThanOrEqual(WIN.width - MARGIN);
  });

  it("keeps inside the window near its bottom edge", () => {
    const hole = { left: 6, top: 760, width: 236, height: 36 };
    const at = placeCard(hole, CARD, WIN);
    expect(at.top + CARD.height).toBeLessThanOrEqual(WIN.height - MARGIN);
  });

  it("stands in the middle without a target, or where nothing fits", () => {
    expect(placeCard(null, CARD, WIN)).toEqual({ left: 480, top: 310 });
    const huge = { left: 0, top: 0, width: 1280, height: 800 };
    expect(placeCard(huge, CARD, WIN)).toEqual({ left: 480, top: 310 });
  });
});

describe("splitScrim", () => {
  it("splits the scrim token into an opaque colour and its alpha in every theme", () => {
    expect(splitScrim("rgb(5 7 10 / .62)")).toEqual({ colour: "rgb(5 7 10)", alpha: 0.62 });
    expect(splitScrim("rgb(28 30 36 / .28)")).toEqual({ colour: "rgb(28 30 36)", alpha: 0.28 });
    expect(splitScrim("rgba(3, 7, 15, 0.62)")).toEqual({ colour: "rgb(3 7 15)", alpha: 0.62 });
    expect(splitScrim("rgb(3 7 15 / 50%)").alpha).toBe(0.5);
    expect(splitScrim("nonsense").alpha).toBeGreaterThan(0);
  });
});
