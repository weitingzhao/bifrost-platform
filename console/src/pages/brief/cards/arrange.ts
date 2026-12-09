import { type PointerEvent as ReactPointerEvent, type RefObject, useState } from 'react'
import type { Target } from '../arrangement'

/*
 * Moving a summary's cards by hand (BRIEF-SPEC 5h, Owner 2026-12-08): while the summary is being edited, a card is
 * dragged onto another and goes before or after it; the order is the summary's order, which the grid packs and the
 * text version reads. A mouse drags after 6 px; a finger holds 280 ms first, so a swipe still scrolls the page.
 */

/** What the grid needs to let its cards be moved: on only while the summary is being edited. */
export type CardArrange = {
  /** Places the user's arrangement holds (widgets and groups); others (named by the address only) stay where they are. */
  movable: (id: string) => boolean
  /** Put a widget or a group before or after a place, or a widget into a group (BRIEF-SPEC 5i). */
  move: (id: string, t: Target) => void
  /** Take a widget off the summary; a group: ungroup it, its widgets stay where it stood. */
  remove: (id: string) => void
  /** A group's title or size. */
  setGroup: (key: string, change: { title?: string; size?: 'L' | 'XL' }) => void
}

/** Where a card dragged to (x, y) lands. Over a card in a group: before or after it there. Over a group elsewhere: into
 *  it (a group dragged goes before or after it instead). Else the nearest place outside groups, before or after by its
 *  half; a place wider than three quarters of the grid is split top and bottom, others left and right. */
export type Drop = ({ to: string; after: boolean } | { into: string }) & { axis: 'x' | 'y' }
export function dropAt(grid: HTMLElement | null, id: string, x: number, y: number): Drop | null {
  if (!grid) return null
  const gw = grid.getBoundingClientRect().width
  const inside = (r: DOMRect) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
  const side = (r: DOMRect, wide: number) => {
    const axis = r.width > wide * 0.75 ? 'y' as const : 'x' as const
    return { axis, after: axis === 'x' ? x > r.left + r.width / 2 : y > r.top + r.height / 2 }
  }
  const dragging = grid.querySelector<HTMLElement>(`.cards-cell[data-id="${id}"]`)
  const groupDragged = dragging?.hasAttribute('data-group') ?? false
  if (!groupDragged) {
    for (const el of grid.querySelectorAll<HTMLElement>('.cards-inner > .cards-cell[data-id]')) {
      if (el.dataset.id === id) continue
      const r = el.getBoundingClientRect()
      if (inside(r)) return { to: el.dataset.id!, ...side(r, el.parentElement!.getBoundingClientRect().width) }
    }
  }
  let best: { d: number; el: HTMLElement; r: DOMRect } | null = null
  for (const el of grid.querySelectorAll<HTMLElement>(':scope > .cards-cell[data-id]')) {
    if (el.dataset.id === id) continue
    const r = el.getBoundingClientRect()
    if (!groupDragged && el.hasAttribute('data-group') && inside(r)) return { into: el.dataset.id!, axis: 'x' }
    const dx = Math.max(r.left - x, 0, x - r.right), dy = Math.max(r.top - y, 0, y - r.bottom)
    const d = Math.hypot(dx, dy)
    if (!best || d < best.d) best = { d, el, r }
  }
  if (!best) return null
  return { to: best.el.dataset.id!, ...side(best.r, gw) }
}

/** The list with id moved before or after to; the list as it was when either is not in it. */
export function moveIn(list: readonly string[], id: string, to: string, after: boolean): string[] {
  if (id === to || !list.includes(id) || !list.includes(to)) return [...list]
  const rest = list.filter(x => x !== id)
  const at = rest.indexOf(to) + (after ? 1 : 0)
  return [...rest.slice(0, at), id, ...rest.slice(at)]
}

/** The drag on a grid's cells: start it from a cell's pointerdown; drop says where it would land now. */
export function useArrange(arrange: CardArrange | undefined, grid: RefObject<HTMLElement | null>) {
  const [drop, setDrop] = useState<(Drop & { id: string }) | null>(null)
  const start = (e: ReactPointerEvent<HTMLElement>, id: string) => {
    if (!arrange || !arrange.movable(id) || e.button > 0) return
    if ((e.target as HTMLElement).closest('.card-size, button, a, input, summary')) return
    // A card in a group is its own drag, not its group's.
    e.stopPropagation()
    const cell = e.currentTarget
    const touch = e.pointerType === 'touch'
    const x0 = e.clientX, y0 = e.clientY
    let on = false
    let last: Drop | null = null
    const activate = () => { on = true; cell.setAttribute('data-dragging', '') }
    const timer = touch ? window.setTimeout(activate, 280) : undefined
    // Once a held finger drags, the page must not scroll under it.
    const hold = (ev: TouchEvent) => { if (on) ev.preventDefault() }
    const moved = (ev: PointerEvent) => {
      const dx = ev.clientX - x0, dy = ev.clientY - y0
      if (!on) {
        if (Math.hypot(dx, dy) < 6) return
        if (touch) { end(false); return }
        activate()
      }
      cell.style.transform = `translate(${dx}px, ${dy}px)`
      last = dropAt(grid.current, id, ev.clientX, ev.clientY)
      setDrop(last ? { ...last, id } : null)
    }
    const up = () => end(true)
    const cancel = () => end(false)
    const end = (commit: boolean) => {
      window.clearTimeout(timer)
      document.removeEventListener('pointermove', moved)
      document.removeEventListener('pointerup', up)
      document.removeEventListener('pointercancel', cancel)
      document.removeEventListener('touchmove', hold)
      cell.style.transform = ''
      cell.removeAttribute('data-dragging')
      if (commit && on && last) arrange.move(id, 'into' in last ? { into: last.into } : { to: last.to, after: last.after })
      setDrop(null)
    }
    document.addEventListener('pointermove', moved)
    document.addEventListener('pointerup', up)
    document.addEventListener('pointercancel', cancel)
    document.addEventListener('touchmove', hold, { passive: false })
  }
  return { drop, start }
}
