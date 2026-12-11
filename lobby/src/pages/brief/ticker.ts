import { useSyncExternalStore } from 'react'

/*
 * One clock for the brief page: the head's "read 12s ago", the countdown to the next read and each card's own count
 * all tick from the same second (Owner 12-07: the times as seconds ago and a countdown, so the page reads as live).
 * One interval for every subscriber, running only while something listens.
 */
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | null = null
let now = Date.now()

function subscribe(fn: () => void) {
  listeners.add(fn)
  if (!timer) timer = setInterval(() => { now = Date.now(); listeners.forEach(l => l()) }, 1000)
  return () => {
    listeners.delete(fn)
    if (!listeners.size && timer) { clearInterval(timer); timer = null }
  }
}

/** The time now, a new value every second. */
export function useNow(): number {
  return useSyncExternalStore(subscribe, () => now, () => now)
}

/** How long ago, short: 12s, 4m, 2h 25m, 3d. */
export function agoText(ms: number, at: number = Date.now()): string {
  const s = Math.max(0, Math.round((at - ms) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h${m % 60 ? ` ${m % 60}m` : ''}`
  return `${Math.floor(h / 24)}d`
}

/** Seconds left until a read due at `due`; 0 once it is due (the read is on its way). */
export function leftText(due: number, at: number = Date.now()): string {
  return `${Math.max(0, Math.ceil((due - at) / 1000))}s`
}

/** "60 s" → 60000; anything else (on open, when written) → null: no countdown. */
export function everyMs(every: string | undefined): number | null {
  const m = /^(\d+)\s*s$/.exec((every ?? '').trim())
  return m ? Number(m[1]) * 1000 : null
}
