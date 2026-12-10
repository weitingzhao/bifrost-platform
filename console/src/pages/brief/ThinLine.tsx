import { type KeyboardEvent as Key, type MouseEvent as Click, type ReactNode, useEffect, useRef, useState } from 'react'

/*
 * One thin line that says where the page stands, each part of it a menu: the mouse on a part opens it, a tap opens and
 * closes it, Enter, Space or Down opens it and goes in. It stays open while the numbers under it are read again.
 */

export type LinePart = { id: string; /** What it is, for who does not see it. */ name: string; face: ReactNode; menu: ReactNode }

/** Before the first opens, so that crossing the line opens none; and after the mouse has left, so that a slip does not close one. */
const OPENS = 90, CLOSES = 220

export function ThinLine({ parts, children }: { parts: readonly LinePart[]; children?: ReactNode }) {
  const [open, setOpen] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null), timer = useRef(0), into = useRef(false)
  const set = (to: string | null) => { window.clearTimeout(timer.current); setOpen(to) }
  const soon = (to: string | null, ms: number) => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => { if (to || !document.activeElement?.closest('.lf-drop input')) setOpen(to) }, ms) }
  const goIn = () => box.current?.querySelector<HTMLElement>('.lf-drop :is(a, button)')?.focus()
  useEffect(() => () => window.clearTimeout(timer.current), [])
  useEffect(() => {
    if (!open) return
    const line = box.current!
    if (into.current) { into.current = false; goIn() }
    // Before the page's own Escape, which leaves the widget.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      if (line.contains(document.activeElement)) line.querySelector<HTMLElement>(`[data-part="${open}"] > button`)?.focus()
      set(null)
    }
    const out = (e: Event) => { if (!line.contains(e.target as Node)) set(null) }
    document.addEventListener('keydown', esc, true); document.addEventListener('pointerdown', out)
    return () => { document.removeEventListener('keydown', esc, true); document.removeEventListener('pointerdown', out) }
  }, [open])
  const faceKey = (e: Key, id: string) => { if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') { e.preventDefault(); if (open === id) goIn(); else { into.current = true; set(id) } } }
  const menuKey = (e: Key) => {
    const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!by || (e.target as Element).matches('input')) return
    e.preventDefault()
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('a, button:not(:disabled)')], at = all.indexOf(document.activeElement as HTMLElement)
    all[(at + by + all.length) % all.length]?.focus()
  }
  const faceClick = (e: Click, id: string) => set((e.nativeEvent as PointerEvent).pointerType !== 'mouse' && open === id ? null : id)
  return (
    <div className="lf-line" ref={box} data-testid="lf-line" onBlur={e => { if (e.relatedTarget && !box.current?.contains(e.relatedTarget)) set(null) }}>
      {parts.map(p => (
        <div key={p.id} className="lf-it" data-part={p.id} {...(open === p.id ? { 'data-open': '' } : {})}
          onPointerEnter={e => { if (e.pointerType === 'mouse') soon(p.id, open ? 0 : OPENS) }} onPointerLeave={e => { if (e.pointerType === 'mouse') soon(null, CLOSES) }}>
          <button type="button" aria-label={p.name} aria-haspopup="true" aria-expanded={open === p.id} onKeyDown={e => faceKey(e, p.id)} onClick={e => faceClick(e, p.id)}>{p.face}</button>
          {open === p.id ? <div className="lf-drop" onKeyDown={menuKey} onClick={e => { if ((e.target as Element).closest('a:not([data-stay])')) set(null) }}><div>{p.menu}</div></div> : null}
        </div>
      ))}
      {children}
    </div>
  )
}
