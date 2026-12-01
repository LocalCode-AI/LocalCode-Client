// The Winter theme's snow, as a small simulation the canvas in Snow.tsx draws. Flakes fall and sway;
// the pointer is wind (flakes make room for it, a quick move blows them along, a click whirls a
// few up); snow settles on the message box's top edge, a key press shakes some of it off and
// sending blows it all away. Pure functions over plain data, so it is tested without a canvas.

export interface Flake {
  x: number; y: number; r: number;
  vx: number; vy: number;
  /** The fall speed it drifts back to. */
  fall: number;
  phase: number; alpha: number;
  /** Seconds left for a flake that only lives once (a whirl, snow shaken off); undefined: it recycles. */
  life?: number;
}

/** Where snow can settle: the top edge of a box, in canvas pixels. */
export interface Ledge { x: number; y: number; w: number }

export interface Pointer { x: number; y: number; vx: number; vy: number }

export interface World {
  w: number; h: number;
  flakes: Flake[];
  ledge: Ledge | null;
  /** Snow on the ledge: one height per PILE_STEP px of its width. */
  pile: number[];
  pointer: Pointer | null;
}

export type Rand = () => number;

export const PILE_STEP = 4;
export const PILE_MAX = 9;
const WIND_RADIUS = 110;
const PUSH = 1400;
const GUST = 0.35;
const SWAY = 14;
const DRAG = 1.8;
const GRAVITY_UP = 160;
const MAX_FLAKES = 90;

/** How many flakes for a window this size: about one per 20 000 px², at most MAX_FLAKES. */
export const flakeCount = (w: number, h: number, light = false) =>
  Math.round(Math.min(MAX_FLAKES, (w * h) / 20_000) * (light ? 0.5 : 1));

function newFlake(w: number, h: number, rand: Rand, top: boolean): Flake {
  const r = 0.8 + rand() * rand() * 2.4;
  const fall = 14 + r * 13 + rand() * 10;
  return {
    x: rand() * w, y: top ? -6 - rand() * 40 : rand() * h, r,
    vx: 0, vy: fall, fall, phase: rand() * Math.PI * 2, alpha: 0.35 + rand() * 0.5,
  };
}

export function makeWorld(w: number, h: number, count: number, rand: Rand = Math.random): World {
  return { w, h, flakes: Array.from({ length: count }, () => newFlake(w, h, rand, false)), ledge: null, pile: [], pointer: null };
}

/** A new size or ledge; the pile keeps what fits. */
export function setLedge(world: World, ledge: Ledge | null): void {
  const cols = ledge ? Math.max(0, Math.floor(ledge.w / PILE_STEP)) : 0;
  if (cols !== world.pile.length) world.pile = Array.from({ length: cols }, (_, i) => world.pile[i] ?? 0);
  world.ledge = ledge;
}

/** Moves the world on by `dt` seconds at time `t`. */
export function step(world: World, dt: number, t: number, rand: Rand = Math.random): void {
  const { w, h, ledge, pile, pointer } = world;
  const keep: Flake[] = [];
  for (const f of world.flakes) {
    // Wind from the pointer: room around it, and its own speed passed on nearby.
    if (pointer) {
      const dx = f.x - pointer.x, dy = f.y - pointer.y;
      const d = Math.hypot(dx, dy);
      if (d < WIND_RADIUS && d > 0.01) {
        const k = (1 - d / WIND_RADIUS) ** 2;
        f.vx += (dx / d) * PUSH * k * dt + pointer.vx * GUST * k * dt * 8;
        f.vy += (dy / d) * PUSH * k * dt + pointer.vy * GUST * k * dt * 8;
      }
    }
    // Back towards a calm fall.
    const ease = Math.exp(-DRAG * dt);
    f.vx *= ease;
    f.vy = f.fall + (f.vy - f.fall) * ease;
    if (f.life !== undefined) f.vy += GRAVITY_UP * dt * 0.25;
    f.x += (f.vx + Math.sin(t * 0.9 + f.phase) * SWAY * (f.r / 2)) * dt;
    f.y += f.vy * dt;
    if (f.x < -8) f.x += w + 16; else if (f.x > w + 8) f.x -= w + 16;

    if (f.life !== undefined) {
      f.life -= dt;
      if (f.life > 0 && f.y < h + 8) keep.push(f);
      continue;
    }
    // Lands on the ledge where it crosses its top edge.
    if (ledge && f.vy > 0 && f.x >= ledge.x && f.x < ledge.x + ledge.w) {
      const col = Math.floor((f.x - ledge.x) / PILE_STEP);
      const top = ledge.y - (pile[col] ?? 0);
      if (f.y >= top && f.y - f.vy * dt < top + 2) {
        settle(pile, col, f.r * 0.55);
        Object.assign(f, newFlake(w, h, rand, true));
      }
    }
    if (f.y > h + 8) Object.assign(f, newFlake(w, h, rand, true));
    keep.push(f);
  }
  world.flakes = keep;
}

/** Adds snow at `col`, spread a little to its neighbours, never above PILE_MAX. */
function settle(pile: number[], col: number, amount: number): void {
  for (let d = -2; d <= 2; d++) {
    const i = col + d;
    if (i < 0 || i >= pile.length) continue;
    pile[i] = Math.min(PILE_MAX, pile[i] + amount * (1 - Math.abs(d) / 3));
  }
}

/** A short-lived flake thrown from (x, y). */
function puff(world: World, x: number, y: number, vx: number, vy: number, rand: Rand): void {
  if (world.flakes.length >= MAX_FLAKES * 2) return;
  const r = 0.8 + rand() * 1.6;
  world.flakes.push({ x, y, r, vx, vy, fall: 18 + r * 10, phase: rand() * 6.3, alpha: 0.5 + rand() * 0.4, life: 1.4 + rand() * 0.8 });
}

/** A key press: some of the snow on the ledge jumps off; `share` of it (all of it on a send). */
export function shake(world: World, share: number, rand: Rand = Math.random): void {
  const { ledge, pile } = world;
  if (!ledge) return;
  pile.forEach((hgt, i) => {
    // A send takes even the dust; a key press leaves what is too thin to jump.
    if (hgt < 0.6) { if (share >= 1) pile[i] = 0; return; }
    const off = hgt * share;
    pile[i] = hgt - off;
    // About one flake for each 2 px of snow that comes off.
    for (let n = 0; n < Math.round(off / 2) && rand() < 0.8; n++) {
      puff(world, ledge.x + (i + rand()) * PILE_STEP, ledge.y - hgt, (rand() - 0.5) * 70, -40 - rand() * 70 * share, rand);
    }
  });
}

/** A click: a few flakes whirl up around (x, y). */
export function whirl(world: World, x: number, y: number, rand: Rand = Math.random): void {
  for (let n = 0; n < 10; n++) {
    const a = rand() * Math.PI * 2, s = 40 + rand() * 80;
    puff(world, x, y, Math.cos(a) * s, Math.sin(a) * s - 30, rand);
  }
}

/** Total snow on the ledge, in px of height summed over its columns (for tests). */
export const pileTotal = (world: World) => world.pile.reduce((a, b) => a + b, 0);
