// The pictures of the advent calendar, drawn on a canvas: the two wallpapers (at full size when
// you save them) and the year-in-code card. Saved through the shell's dialog (src-tauri/src/images.rs).

import { inTauri } from "../files";

export interface YearStats {
  year: number; commits: number; days: number; streak: number; added: number; removed: number; files: number;
  perDay: Record<string, number>; month: number; weekday: number; projects: string[];
}

const fmt = (n: number) => n.toLocaleString("en-US");

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const WEEKDAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

/** The same flakes every time, so the preview and the saved picture match. */
function seeded(seed: number) {
  let s = seed >>> 0
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
}

/* ── Wallpapers ──────────────────────────────────────────────────────────── */

export type Draw = (ctx: CanvasRenderingContext2D, w: number, h: number) => void

/** The L of the logo, snowed on, in the light of the winter edition. */
export const drawSnow: Draw = (ctx, w, h) => {
  const u = Math.min(w, h)
  const g = ctx.createLinearGradient(0, 0, 0, h)
  g.addColorStop(0, '#081020'); g.addColorStop(1, '#10203A')
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h)
  const glow = (x: number, y: number, r: number, color: string) => {
    const rg = ctx.createRadialGradient(x, y, 0, x, y, r)
    rg.addColorStop(0, color); rg.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = rg; ctx.fillRect(0, 0, w, h)
  }
  glow(w * 0.72, h * -0.05, u * 0.9, 'rgba(124,196,255,.16)')
  glow(w * 0.08, h * 0.02, u * 0.6, 'rgba(243,198,108,.07)')
  const rnd = seeded(2026)
  // Threads with their knots, faint, as on the site.
  for (let i = 0; i < 9; i++) {
    const x = w * (0.06 + i * 0.11 + rnd() * 0.03)
    const lg = ctx.createLinearGradient(0, 0, 0, h)
    lg.addColorStop(0, 'rgba(226,236,250,0)'); lg.addColorStop(0.5, 'rgba(226,236,250,.07)'); lg.addColorStop(1, 'rgba(226,236,250,0)')
    ctx.fillStyle = lg; ctx.fillRect(x, 0, Math.max(1, u / 1080), h)
    ctx.fillStyle = 'rgba(226,236,250,.14)'
    for (let k = 0; k < 2; k++) ctx.fillRect(x - u * 0.003, h * (0.15 + rnd() * 0.7), u * 0.007, u * 0.007)
  }
  // The L.
  const size = u * 0.42, bar = size * 0.1
  const x0 = w / 2 - size * 0.3, y0 = h / 2 - size * 0.52
  ctx.fillStyle = '#F2F6FC'
  ctx.fillRect(x0, y0, bar, size)
  ctx.fillRect(x0, y0 + size - bar, size * 0.6, bar)
  // Snow on it: a cap on the stem, a ridge along the foot.
  ctx.fillStyle = '#FFFFFF'
  const cap = (x: number, y: number, wd: number) => {
    ctx.beginPath()
    ctx.moveTo(x - bar * 0.12, y + bar * 0.18)
    ctx.quadraticCurveTo(x + wd * 0.2, y - bar * 0.55, x + wd * 0.55, y - bar * 0.25)
    ctx.quadraticCurveTo(x + wd * 0.85, y - bar * 0.5, x + wd + bar * 0.12, y + bar * 0.18)
    ctx.lineTo(x + wd * 0.8, y + bar * 0.32)
    ctx.quadraticCurveTo(x + wd * 0.72, y + bar * 0.75, x + wd * 0.64, y + bar * 0.32)
    ctx.closePath(); ctx.fill()
  }
  cap(x0, y0, bar)
  cap(x0 + bar, y0 + size - bar, size * 0.6 - bar)
  // Ground.
  ctx.fillStyle = 'rgba(220,232,247,.10)'
  ctx.beginPath(); ctx.moveTo(0, h)
  ctx.bezierCurveTo(w * 0.25, h * 0.86, w * 0.55, h * 0.95, w, h * 0.88); ctx.lineTo(w, h); ctx.fill()
  // Snowfall.
  for (let i = 0; i < 260; i++) {
    const r = (0.4 + rnd() * 1.8) * (u / 1080)
    ctx.globalAlpha = 0.25 + rnd() * 0.55
    ctx.beginPath(); ctx.arc(rnd() * w, rnd() * h, r, 0, 6.283); ctx.fillStyle = '#F0F6FF'; ctx.fill()
  }
  ctx.globalAlpha = 1
}

/** The L as a candy cane, on a light winter morning. */
export const drawCane: Draw = (ctx, w, h) => {
  const u = Math.min(w, h)
  const g = ctx.createLinearGradient(0, 0, 0, h)
  g.addColorStop(0, '#FFF8F6'); g.addColorStop(1, '#F6E3E0')
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h)
  const rnd = seeded(1224)
  const size = u * 0.62, bar = size * 0.12
  const x0 = w / 2 - size * 0.3, y0 = h / 2 - size * 0.55
  const shape = () => {
    ctx.beginPath()
    ctx.roundRect(x0, y0, bar, size, bar / 2)
    ctx.roundRect(x0, y0 + size - bar, size * 0.6, bar, bar / 2)
  }
  ctx.save(); ctx.shadowColor = 'rgba(120,20,40,.18)'; ctx.shadowBlur = u * 0.04; ctx.shadowOffsetY = u * 0.015
  ctx.fillStyle = '#FFFFFF'; shape(); ctx.fill(); ctx.restore()
  ctx.save(); shape(); ctx.clip()
  ctx.fillStyle = '#C8243A'
  const step = bar * 0.9
  for (let k = -size; k < size * 2; k += step * 2) {
    ctx.beginPath()
    ctx.moveTo(x0 + k, y0 + size + bar); ctx.lineTo(x0 + k + step, y0 + size + bar)
    ctx.lineTo(x0 + k + step + size * 1.4, y0 - size * 0.4); ctx.lineTo(x0 + k + size * 1.4, y0 - size * 0.4)
    ctx.closePath(); ctx.fill()
  }
  ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(x0 + bar * 0.18, y0, bar * 0.16, size)
  ctx.restore()
  for (let i = 0; i < 140; i++) {
    ctx.globalAlpha = 0.25 + rnd() * 0.4
    ctx.fillStyle = rnd() > 0.5 ? '#E7B9C0' : '#D9C6C9'
    ctx.beginPath(); ctx.arc(rnd() * w, rnd() * h, (0.6 + rnd() * 2) * (u / 1080), 0, 6.283); ctx.fill()
  }
  ctx.globalAlpha = 1
}

export function render(draw: Draw, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  draw(c.getContext('2d')!, w, h)
  return c
}

/** The card, 1200 by 675: the numbers and every day of the year as a square. */
export function drawCard(ctx: CanvasRenderingContext2D, s: YearStats): void {
  const W = 1200, H = 675
  const g = ctx.createLinearGradient(0, 0, W, H)
  g.addColorStop(0, '#0A111E'); g.addColorStop(1, '#14233D')
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
  const rg = ctx.createRadialGradient(W * 0.8, -40, 0, W * 0.8, -40, 700)
  rg.addColorStop(0, 'rgba(124,196,255,.18)'); rg.addColorStop(1, 'rgba(124,196,255,0)')
  ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H)
  const mono = '"Cascadia Mono", "SF Mono", Menlo, Consolas, monospace'
  const serif = '"Instrument Serif", Georgia, serif'
  ctx.fillStyle = '#F3C66C'; ctx.font = `600 16px ${mono}`; ctx.textBaseline = 'alphabetic'
  ctx.fillText(`MY ${s.year} IN CODE`, 64, 84)
  ctx.fillStyle = '#F2F6FC'; ctx.font = `400 92px ${serif}`
  ctx.fillText(`${fmt(s.commits)} commits`, 60, 178)
  ctx.fillStyle = '#A7B4C8'; ctx.font = `italic 400 40px ${serif}`
  ctx.fillText(`on ${s.days} days, ${s.streak} in a row at best.`, 64, 232)
  const facts: Array<[string, string]> = [
    ['LINES WRITTEN', `+${fmt(s.added)}`], ['LINES REMOVED', `−${fmt(s.removed)}`],
    ['BUSIEST MONTH', MONTHS[s.month]], ['FAVOURITE DAY', WEEKDAYS[s.weekday]],
  ]
  facts.forEach(([k, v], i) => {
    const x = 64 + i * 270
    ctx.fillStyle = '#8796AD'; ctx.font = `600 13px ${mono}`; ctx.fillText(k, x, 300)
    ctx.fillStyle = i === 0 ? '#7FD3A0' : i === 1 ? '#F29BB5' : '#F2F6FC'; ctx.font = `400 40px ${serif}`; ctx.fillText(v, x, 346)
  })
  // Every day of the year, a week per column.
  const cell = 14, gap = 4, x0 = 64, y0 = 410
  const YEAR = s.year
  const jan1 = new Date(YEAR, 0, 1)
  const max = Math.max(1, ...Object.values(s.perDay))
  const days = new Date(YEAR, 1, 29).getMonth() === 1 ? 366 : 365
  for (let d = 0; d < days; d++) {
    const t = new Date(YEAR, 0, 1 + d)
    const col = Math.floor((d + jan1.getDay()) / 7), row = t.getDay()
    const key = `${YEAR}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
    const n = s.perDay[key] || 0
    ctx.fillStyle = n ? `rgba(124,196,255,${0.25 + 0.75 * Math.min(1, n / Math.max(1, max * 0.6))})` : 'rgba(226,236,250,.06)'
    ctx.beginPath(); ctx.roundRect(x0 + col * (cell + gap), y0 + row * (cell + gap), cell, cell, 3); ctx.fill()
  }
  ctx.fillStyle = '#F2F6FC'
  ctx.fillRect(W - 96, H - 80, 4, 34); ctx.fillRect(W - 96, H - 50, 22, 4)
  ctx.fillStyle = '#8796AD'; ctx.font = `500 15px ${mono}`; ctx.textAlign = 'right'
  ctx.fillText('LocalCode', W - 112, H - 52); ctx.textAlign = 'left'
}


/** A canvas as a PNG, through the save dialog in the app, a download in a plain browser. null: cancelled. */
export async function savePng(c: HTMLCanvasElement, name: string): Promise<{ ok: true; path?: string } | { ok: false; error: string } | null> {
  const url = c.toDataURL("image/png");
  if (!inTauri()) {
    const a = document.createElement("a");
    a.href = url; a.download = name; a.click();
    return { ok: true };
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const path = await invoke<string | null>("save_image", { defaultName: name, data: url.slice(url.indexOf(",") + 1) });
    return path ? { ok: true, path } : null;
  } catch (e) {
    return { ok: false, error: typeof e === "string" && e ? e : "Could not save the picture." };
  }
}
