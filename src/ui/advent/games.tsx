// The three games behind doors 6, 13 and 20. Each one is a canvas in the door, played with the keys
// or by touch, and keeps its best score in this browser only.

import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, type IconName } from "../Icon";

const C = {
  bg: '#0C1626', grid: 'rgba(220,235,255,.05)', text: '#F2F6FC', dim: '#8796AD',
  blue: '#7CC4FF', blueSoft: '#B6DEFF', candle: '#F3C66C', rose: '#F29BB5', green: '#7FD3A0', violet: '#CDB8F0', red: '#F2737C', snow: '#F0F6FF',
}

function useBest(key: string): [number, (n: number) => void] {
  const [best, setBest] = useState(0)
  useEffect(() => { setBest(Number(localStorage.getItem(key)) || 0) }, [key])
  // Read the stored best when a game ends: the games keep this function from their first render.
  return [best, (n: number) => {
    const stored = Number(localStorage.getItem(key)) || 0
    if (n <= stored) return
    setBest(n)
    try { localStorage.setItem(key, String(n)) } catch { /* private mode */ }
  }]
}

/** A canvas that is sharp on any screen, `w` by `h` in CSS pixels as drawn. */
function setup(c: HTMLCanvasElement, w: number, h: number) {
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  c.width = w * dpr; c.height = h * dpr
  const ctx = c.getContext('2d')!
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  return ctx
}

function Board({ score, best, note, children }: { score: number; best: number; note: string; children: ComponentChildren }) {
  return (
    <div class="adv-game">
      <div class="adv-game-bar micro"><span>SCORE <b>{score}</b></span><span>BEST <b>{best}</b></span></div>
      {children}
      <p class="adv-game-note">{note}</p>
    </div>
  )
}

const ARROWS: Record<string, [number, number]> = {
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
  w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0], W: [0, -1], S: [0, 1], A: [-1, 0], D: [1, 0],
}

/* ── Snake on the thread ─────────────────────────────────────────────────── */

export function Snake(): JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [score, setScore] = useState(0)
  const [best, keep] = useBest('lc.advent.snake')
  const [state, setState] = useState<'ready' | 'play' | 'over'>('ready')
  const api = useRef<{ start: () => void; turn: (d: [number, number]) => void } | null>(null)

  useEffect(() => {
    const c = canvas.current!
    const COLS = 21, ROWS = 15, S = 24, W = COLS * S, H = ROWS * S
    const ctx = setup(c, W, H)
    let snake: Array<[number, number]> = []
    let dir: [number, number] = [1, 0]
    let queue: Array<[number, number]> = []
    let food: [number, number] = [0, 0]
    let pts = 0, step = 140, acc = 0, last = 0, raf = 0, alive = false, t = 0

    const place = () => {
      do food = [Math.floor(Math.random() * COLS), Math.floor(Math.random() * ROWS)]
      while (snake.some(([x, y]) => x === food[0] && y === food[1]))
    }
    const start = () => {
      snake = [[6, 7], [5, 7], [4, 7]]; dir = [1, 0]; queue = []; pts = 0; step = 140; alive = true
      place(); setScore(0); setState('play')
    }
    const turn = (d: [number, number]) => {
      const lastDir = queue.length ? queue[queue.length - 1] : dir
      if (d[0] === -lastDir[0] && d[1] === -lastDir[1]) return
      if (d[0] === lastDir[0] && d[1] === lastDir[1]) return
      if (queue.length < 3) queue.push(d)
    }
    api.current = { start, turn }

    const draw = () => {
      ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H)
      ctx.fillStyle = C.grid
      for (let x = 0; x < COLS; x++) for (let y = 0; y < ROWS; y++) ctx.fillRect(x * S + S / 2 - 1, y * S + S / 2 - 1, 2, 2)
      if (!snake.length) return
      // The food: a knot, breathing.
      const pulse = 1 + Math.sin(t * 5) * 0.12
      ctx.fillStyle = C.candle
      ctx.beginPath(); ctx.arc(food[0] * S + S / 2, food[1] * S + S / 2, 6 * pulse, 0, 6.283); ctx.fill()
      ctx.strokeStyle = 'rgba(243,198,108,.25)'; ctx.lineWidth = 2
      ctx.beginPath(); ctx.arc(food[0] * S + S / 2, food[1] * S + S / 2, 10 * pulse, 0, 6.283); ctx.stroke()
      // The snake: one thread, its knots where it bends, the head a bright knot.
      ctx.strokeStyle = C.blue; ctx.lineWidth = 8; ctx.lineCap = 'round'; ctx.lineJoin = 'round'
      ctx.beginPath()
      snake.forEach(([x, y], i) => { const px = x * S + S / 2, py = y * S + S / 2; i ? ctx.lineTo(px, py) : ctx.moveTo(px, py) })
      ctx.stroke()
      const [hx, hy] = snake[0]
      ctx.fillStyle = alive ? C.blueSoft : C.red
      ctx.beginPath(); ctx.arc(hx * S + S / 2, hy * S + S / 2, 8, 0, 6.283); ctx.fill()
    }

    const tick = () => {
      if (queue.length) dir = queue.shift()!
      const head: [number, number] = [snake[0][0] + dir[0], snake[0][1] + dir[1]]
      const hitWall = head[0] < 0 || head[1] < 0 || head[0] >= COLS || head[1] >= ROWS
      const ate = head[0] === food[0] && head[1] === food[1]
      const body = ate ? snake : snake.slice(0, -1)
      if (hitWall || body.some(([x, y]) => x === head[0] && y === head[1])) {
        alive = false; setState('over'); keep(pts); return
      }
      snake = [head, ...body]
      if (ate) { pts += 1; setScore(pts); step = Math.max(70, step - 3); place() }
    }

    const frame = (now: number) => {
      const dt = Math.min(100, now - (last || now)); last = now; t += dt / 1000
      if (alive) { acc += dt; while (acc >= step && alive) { acc -= step; tick() } }
      draw()
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
      }, [])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const d = ARROWS[e.key]
      if (d) { e.preventDefault(); if (state === 'play') api.current?.turn(d); else api.current?.start() }
      else if (e.key === ' ' || e.key === 'Enter') { if (state !== 'play') { e.preventDefault(); api.current?.start() } }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [state])

  const touch = useRef<[number, number] | null>(null)
  return (
    <Board score={score} best={best} note="Arrow keys or WASD. On a phone, swipe.">
      <div class="adv-canvas"
        onPointerDown={(e) => { touch.current = [e.clientX, e.clientY]; if (state !== 'play') api.current?.start() }}
        onPointerUp={(e) => {
          const s = touch.current; touch.current = null
          if (!s || state !== 'play') return
          const dx = e.clientX - s[0], dy = e.clientY - s[1]
          if (Math.max(Math.abs(dx), Math.abs(dy)) < 18) return
          api.current?.turn(Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)])
        }}>
        <canvas ref={canvas} style={{ aspectRatio: '21 / 15' }} />
        {state !== 'play' ? (
          <button type="button" class="adv-start" onClick={() => api.current?.start()}>
            {state === 'over' ? <>You bit your own thread. <b>{score}</b> knots.<span>Play again</span></> : <>Collect the knots.<span>Start</span></>}
          </button>
        ) : null}
      </div>
    </Board>
  )
}

/* ── Snowball bugs ───────────────────────────────────────────────────────── */

export function Snowball(): JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [score, setScore] = useState(0)
  const [best, keep] = useBest('lc.advent.snowball')
  const [left, setLeft] = useState(40)
  const [state, setState] = useState<'ready' | 'play' | 'over'>('ready')
  const api = useRef<{ start: () => void; throwAt: (x: number, y: number) => void } | null>(null)

  useEffect(() => {
    const c = canvas.current!
    const W = 504, H = 360
    const ctx = setup(c, W, H)
    type Bug = { x: number; y: number; born: number; life: number; hit: number }
    type Ball = { x: number; y: number; t: number }
    let bugs: Bug[] = [], balls: Ball[] = [], puffs: Array<{ x: number; y: number; t: number }> = []
    const flakes = Array.from({ length: 50 }, () => ({ x: Math.random() * W, y: Math.random() * H, r: 0.6 + Math.random() * 1.4, v: 12 + Math.random() * 18 }))
    let t = 0, last = 0, raf = 0, end = 0, next = 0, pts = 0, playing = false
    const MOUNDS = [[70, 300], [190, 318], [320, 304], [440, 316], [130, 220], [260, 236], [390, 222]]

    const start = () => { bugs = []; balls = []; puffs = []; pts = 0; end = t + 40; next = t + 0.4; playing = true; setScore(0); setLeft(40); setState('play') }
    const throwAt = (x: number, y: number) => { if (playing) balls.push({ x, y, t: 0 }) }
    api.current = { start, throwAt }

    const drawBug = (b: Bug) => {
      const age = t - b.born
      const rise = Math.min(1, age / 0.18) * (b.hit ? Math.max(0, 1 - (t - b.hit) / 0.25) : Math.min(1, (b.life - age) / 0.18))
      ctx.save(); ctx.translate(b.x, b.y - 14 * rise); ctx.globalAlpha = rise
      ctx.strokeStyle = '#2B1A22'; ctx.lineWidth = 2
      for (const s of [-1, 1]) for (const k of [-5, 0, 5]) { ctx.beginPath(); ctx.moveTo(0, k); ctx.lineTo(s * 13, k + s * 2 - 2); ctx.stroke() }
      ctx.fillStyle = b.hit ? C.snow : C.red
      ctx.beginPath(); ctx.ellipse(0, 0, 9, 11, 0, 0, 6.283); ctx.fill()
      ctx.fillStyle = '#2B1A22'; ctx.beginPath(); ctx.arc(0, -10, 5, 0, 6.283); ctx.fill()
      ctx.fillRect(-0.75, -6, 1.5, 16)
      ctx.restore()
    }

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - (last || now)) / 1000); last = now; t += dt
      if (playing) {
        if (t >= next) {
          const free = MOUNDS.filter(([x, y]) => !bugs.some((b) => b.x === x && b.y === y))
          if (free.length) { const [x, y] = free[Math.floor(Math.random() * free.length)]; bugs.push({ x, y, born: t, life: Math.max(0.8, 1.7 - (40 - (end - t)) * 0.02), hit: 0 }) }
          next = t + 0.35 + Math.random() * 0.5
        }
        const rest = Math.max(0, Math.ceil(end - t))
        setLeft((l) => (l === rest ? l : rest))
        if (t >= end) { playing = false; setState('over'); keep(pts) }
      }
      bugs = bugs.filter((b) => (b.hit ? t - b.hit < 0.25 : t - b.born < b.life))
      for (const ball of balls) {
        ball.t += dt / 0.28
        if (ball.t >= 1) {
          puffs.push({ x: ball.x, y: ball.y, t: 0 })
          const target = bugs.find((b) => !b.hit && Math.hypot(b.x - ball.x, b.y - 14 - ball.y) < 26)
          if (target) { target.hit = t; pts += 1; setScore(pts) }
        }
      }
      balls = balls.filter((b) => b.t < 1)
      puffs.forEach((p) => (p.t += dt / 0.4)); puffs = puffs.filter((p) => p.t < 1)

      const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#0A111E'); g.addColorStop(1, '#16243C')
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
      ctx.fillStyle = C.snow
      for (const f of flakes) { f.y += f.v * dt; if (f.y > H) { f.y = -4; f.x = Math.random() * W } ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.283); ctx.fill() }
      ctx.globalAlpha = 1
      // Bugs sit behind their mound of snow and rise out of it.
      const rows = [...MOUNDS].sort((a, b) => a[1] - b[1])
      for (const [x, y] of rows) {
        for (const b of bugs) if (b.x === x && b.y === y) drawBug(b)
        ctx.fillStyle = '#DCE8F7'
        ctx.beginPath(); ctx.ellipse(x, y + 6, 34, 14, 0, Math.PI, 0); ctx.fill()
        ctx.fillStyle = '#C3D3E8'; ctx.fillRect(x - 34, y + 6, 68, 3)
      }
      for (const b of balls) {
        const sx = W / 2, sy = H + 10, e = 1 - (1 - b.t) * (1 - b.t)
        const x = sx + (b.x - sx) * e, y = sy + (b.y - sy) * e - Math.sin(b.t * Math.PI) * 40
        ctx.fillStyle = C.snow; ctx.beginPath(); ctx.arc(x, y, 7 - b.t * 3, 0, 6.283); ctx.fill()
      }
      for (const p of puffs) {
        ctx.fillStyle = C.snow; ctx.globalAlpha = 1 - p.t
        for (let i = 0; i < 6; i++) { const a = i * 1.047; ctx.beginPath(); ctx.arc(p.x + Math.cos(a) * 16 * p.t, p.y + Math.sin(a) * 16 * p.t, 2.5, 0, 6.283); ctx.fill() }
        ctx.globalAlpha = 1
      }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
      }, [])

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.key === ' ' || e.key === 'Enter') && state !== 'play') { e.preventDefault(); api.current?.start() } }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [state])

  return (
    <Board score={score} best={best} note={state === 'play' ? `${left} seconds left` : 'Click or tap a bug to throw. 40 seconds.'}>
      <div class="adv-canvas adv-aim" onPointerDown={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        api.current?.throwAt(((e.clientX - r.left) / r.width) * 504, ((e.clientY - r.top) / r.height) * 360)
      }}>
        <canvas ref={canvas} style={{ aspectRatio: '504 / 360' }} />
        {state !== 'play' ? (
          <button type="button" class="adv-start" onClick={(e) => { e.stopPropagation(); api.current?.start() }} onPointerDown={(e) => e.stopPropagation()}>
            {state === 'over' ? <>Time. <b>{score}</b> bugs hit.<span>Play again</span></> : <>Bugs in the snow.<span>Start</span></>}
          </button>
        ) : null}
      </div>
    </Board>
  )
}

/* ── Stacktrace: falling blocks of code ──────────────────────────────────── */

const SHAPES: Array<{ cells: Array<[number, number]>; color: string; glyph: string }> = [
  { cells: [[0, 1], [1, 1], [2, 1], [3, 1]], color: C.blue, glyph: '=>' },
  { cells: [[0, 0], [1, 0], [0, 1], [1, 1]], color: C.candle, glyph: '{}' },
  { cells: [[1, 0], [0, 1], [1, 1], [2, 1]], color: C.violet, glyph: '()' },
  { cells: [[1, 0], [2, 0], [0, 1], [1, 1]], color: C.green, glyph: ';' },
  { cells: [[0, 0], [1, 0], [1, 1], [2, 1]], color: C.rose, glyph: '[]' },
  { cells: [[0, 0], [0, 1], [1, 1], [2, 1]], color: C.blueSoft, glyph: '<>' },
  { cells: [[2, 0], [0, 1], [1, 1], [2, 1]], color: C.red, glyph: '//' },
]

export function Stack(): JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [score, setScore] = useState(0)
  const [lines, setLines] = useState(0)
  const [best, keep] = useBest('lc.advent.stack')
  const [state, setState] = useState<'ready' | 'play' | 'over'>('ready')
  const api = useRef<{ start: () => void; move: (dx: number) => void; rotate: () => void; soft: () => void; drop: () => void } | null>(null)

  useEffect(() => {
    const c = canvas.current!
    const COLS = 10, ROWS = 18, S = 22, W = COLS * S, H = ROWS * S
    const ctx = setup(c, W, H)
    type Piece = { s: number; cells: Array<[number, number]>; x: number; y: number }
    let grid: Array<Array<number | null>> = []
    let piece: Piece | null = null
    let pts = 0, cleared = 0, acc = 0, last = 0, raf = 0, playing = false, flash = 0, flashRows: number[] = []
    let bag: number[] = []

    const nextShape = () => { if (!bag.length) bag = [0, 1, 2, 3, 4, 5, 6].sort(() => Math.random() - 0.5); return bag.pop()! }
    const fits = (cells: Array<[number, number]>, x: number, y: number) =>
      cells.every(([cx, cy]) => { const gx = cx + x, gy = cy + y; return gx >= 0 && gx < COLS && gy < ROWS && (gy < 0 || grid[gy][gx] === null) })
    const spawn = () => {
      const s = nextShape()
      piece = { s, cells: SHAPES[s].cells.map(([x, y]) => [x, y] as [number, number]), x: 3, y: -1 }
      if (!fits(piece.cells, piece.x, piece.y + 1)) { playing = false; piece = null; setState('over'); keep(pts) }
    }
    const speed = () => Math.max(110, 650 - Math.floor(cleared / 8) * 60)
    const lock = () => {
      if (!piece) return
      for (const [cx, cy] of piece.cells) { const gy = cy + piece.y; if (gy < 0) { playing = false; setState('over'); keep(pts); return } grid[gy][cx + piece.x] = piece.s }
      const full = grid.map((r, i) => (r.every((v) => v !== null) ? i : -1)).filter((i) => i >= 0)
      if (full.length) {
        flashRows = full; flash = 1
        grid = [...Array.from({ length: full.length }, () => Array(COLS).fill(null)), ...grid.filter((_, i) => !full.includes(i))]
        cleared += full.length; pts += [0, 100, 300, 500, 800][full.length] * (1 + Math.floor(cleared / 8))
        setScore(pts); setLines(cleared)
      }
      spawn()
    }
    const fall = () => { if (!piece) return; if (fits(piece.cells, piece.x, piece.y + 1)) piece.y++; else lock() }
    api.current = {
      start: () => { grid = Array.from({ length: ROWS }, () => Array(COLS).fill(null)); pts = 0; cleared = 0; bag = []; playing = true; setScore(0); setLines(0); setState('play'); spawn() },
      move: (dx) => { if (piece && playing && fits(piece.cells, piece.x + dx, piece.y)) piece.x += dx },
      rotate: () => {
        if (!piece || !playing || piece.s === 1) return
        const size = piece.s === 0 ? 4 : 3
        const turned = piece.cells.map(([x, y]) => [size - 1 - y, x] as [number, number])
        for (const kick of [0, -1, 1, -2, 2]) if (fits(turned, piece.x + kick, piece.y)) { piece.cells = turned; piece.x += kick; return }
      },
      soft: () => { if (playing) { fall(); acc = 0 } },
      drop: () => { if (!piece || !playing) return; while (piece && fits(piece.cells, piece.x, piece.y + 1)) piece.y++; lock() },
    }

    const cell = (x: number, y: number, s: number, alpha = 1) => {
      const sh = SHAPES[s]
      ctx.globalAlpha = alpha
      ctx.fillStyle = sh.color
      ctx.beginPath(); ctx.roundRect(x * S + 1, y * S + 1, S - 2, S - 2, 4); ctx.fill()
      ctx.fillStyle = 'rgba(10,17,30,.55)'
      ctx.font = '600 10px "Cascadia Mono", Menlo, Consolas, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      ctx.fillText(sh.glyph, x * S + S / 2, y * S + S / 2 + 0.5)
      ctx.globalAlpha = 1
    }
    const frame = (now: number) => {
      const dt = Math.min(100, now - (last || now)); last = now
      if (playing) { acc += dt; if (acc >= speed()) { acc = 0; fall() } }
      flash = Math.max(0, flash - dt / 400)
      ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H)
      ctx.fillStyle = C.grid
      for (let x = 1; x < COLS; x++) ctx.fillRect(x * S, 0, 1, H)
      grid.forEach((row, y) => row.forEach((v, x) => { if (v !== null) cell(x, y, v) }))
      if (piece) {
        let gy = piece.y
        while (fits(piece.cells, piece.x, gy + 1)) gy++
        for (const [cx, cy] of piece.cells) if (cy + gy >= 0) cell(cx + piece.x, cy + gy, piece.s, 0.18)
        for (const [cx, cy] of piece.cells) if (cy + piece.y >= 0) cell(cx + piece.x, cy + piece.y, piece.s)
      }
      if (flash > 0) {
        ctx.fillStyle = `rgba(127,211,160,${flash * 0.5})`
        for (const r of flashRows) ctx.fillRect(0, r * S, W, S)
      }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
      }, [])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const a = api.current
      if (!a) return
      if (state !== 'play') { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); a.start() } return }
      const map: Record<string, () => void> = {
        ArrowLeft: () => a.move(-1), ArrowRight: () => a.move(1), ArrowUp: a.rotate, ArrowDown: a.soft, ' ': a.drop,
        a: () => a.move(-1), d: () => a.move(1), w: a.rotate, s: a.soft,
      }
      const fn = map[e.key]
      if (fn) { e.preventDefault(); fn() }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [state])

  const pad = (label: string, icon: IconName, fn: () => void) => (
    <button type="button" aria-label={label} title={label} onClick={fn}><Icon name={icon} /></button>
  )
  return (
    <Board score={score} best={best} note={`${lines} lines compiled. Arrows move and turn, space drops.`}>
      <div class="adv-stack">
        <div class="adv-canvas">
          <canvas ref={canvas} style={{ aspectRatio: '10 / 18' }} />
          {state !== 'play' ? (
            <button type="button" class="adv-start" onClick={() => api.current?.start()}>
              {state === 'over' ? <>Stack overflow. <b>{score}</b> points.<span>Play again</span></> : <>Fill a line, it compiles.<span>Start</span></>}
            </button>
          ) : null}
        </div>
        <div class="adv-pad">
          {pad('Turn', 'retry', () => api.current?.rotate())}
          {pad('Left', 'back', () => api.current?.move(-1))}
          {pad('Down', 'down', () => api.current?.soft())}
          {pad('Right', 'forward', () => api.current?.move(1))}
          {pad('Drop', 'download', () => api.current?.drop())}
        </div>
      </div>
    </Board>
  )
}
