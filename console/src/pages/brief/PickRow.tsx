import { type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { type Scope, scopeAddress } from './scope'
import { countOf, totalOf } from './scopeClasses'
import { textOf } from './scopeWidgets'
import { type Widget, inRed } from './widgets/widget'

/** What a widget puts into its class's number: so many, or so many of so many; nothing for one that counts none. */
const partOf = (w: Widget): string => { const t = totalOf(w.kind, [w]), c = countOf(w); return w.kind === 'health' ? (t ? textOf(t) : w.met === null ? '–' : '') : !c ? '' : c.of == null ? String(c.n) : `${c.n}/${c.of}` }

/** How many lines things of these widths take in a row this wide. */
const linesOf = (ws: readonly number[], room: number, gap: number) => ws.reduce<[number, number]>(([n, at], w) => (at + w > room && at ? [n + 1, w + gap] : [n, at + w + gap]), [1, 0])[0]

/** Which of the row's things stand in its lines, with room kept for the one that says how many more: null, all of
 *  them, when they do; else the first, then the picked, then the rest in order. */
export function standing(ws: readonly number[], on: readonly boolean[], more: number, room: number, gap: number, lines: number): number[] | null {
  if (linesOf(ws, room, gap) <= lines) return null
  const all = ws.map((_, i) => i), first = [...all.filter(i => !i || on[i]), ...all.filter(i => i && !on[i])]
  for (let n = first.length - 1; n > 1; n--) {
    const stand = first.slice(0, n).sort((a, b) => a - b)
    if (linesOf([...stand.map(i => ws[i]!), more], room, gap) <= lines) return stand
  }
  return [0]
}

/** Those that do not stay measurable and unseen. */
function useFit(row: RefObject<HTMLElement | null>, key: string, lines: number): number[] | null {
  const [fit, setFit] = useState<number[] | null>(null)
  useLayoutEffect(() => {
    const r = row.current
    if (!r) return
    const measure = () => {
      const all = [...r.querySelectorAll<HTMLElement>('[data-pick]')], room = r.clientWidth
      if (!room) return
      const next = standing(all.map(x => x.offsetWidth), all.map(x => x.hasAttribute('aria-current')), Math.max(r.querySelector<HTMLElement>('[data-more]')?.offsetWidth ?? 0, 80), room, parseFloat(getComputedStyle(r).columnGap) || 0, lines)
      setFit(was => (was?.join() === next?.join() ? was : next))
    }
    measure()
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(r)
    return () => ro?.disconnect()
  }, [row, key, lines])
  return fit
}

/** Which widgets. With all of them shown, one picked is shown alone; another is added, one picked already is taken back,
 *  and with none left all are shown. Each says what it puts into the number above, which is of those picked; how the page
 *  is kept is not touched. So many lines of it stand, and the rest open from the last. */
export function PickRow({ scope, widgets, picked, sum, lines }: { scope: Scope; widgets: readonly Widget[]; picked: readonly Widget[]; /** What all of them come to. */ sum: string; lines: number }) {
  const row = useRef<HTMLElement>(null)
  const [open, setOpen] = useState(false)
  const on = picked.map(w => w.id)
  const fit = useFit(row, widgets.map(w => w.name + partOf(w) + (on.includes(w.id) ? '*' : '')).join('|') + sum, lines)
  const rest = fit ? widgets.length + 1 - fit.length : 0
  const href = (only: string[]) => scopeAddress({ ...scope, only: only.length === widgets.length ? [] : only })
  return (
    <div className="lf-pickrow"><nav className="lf-picks" ref={row} aria-label="Widgets shown" data-testid="lf-picks" data-picked={on.join() || undefined} {...(open || lines > 1 ? { 'data-wraps': '' } : {})}>
      <a className="lf-pick" data-pick="all" href={href([])} {...(on.length ? {} : { 'aria-current': 'true' as const })}>All{sum ? <b>{sum}</b> : null}</a>
      {widgets.map((w, i) => {
        const is = on.includes(w.id), tone = inRed(w) ? 'bad' : totalOf(w.kind, [w])?.tone ?? w.tone, part = partOf(w)
        return <a key={w.id} className="lf-pick" data-pick={w.id} {...(!open && fit && !fit.includes(i + 1) ? { 'data-rest': '' } : {})} href={href(is ? on.filter(x => x !== w.id) : [...on, w.id])} title={is ? `Show the page without ${w.name}` : on.length ? `Show ${w.name} too` : `Show ${w.name} alone`} {...(is ? { 'aria-current': 'true' as const } : {})}>{w.name}{part ? <b {...(tone ? { 'data-tone': tone } : {})}>{part}</b> : w.dark ? <small>not read</small> : null}</a>
      })}
      <button type="button" className="lf-pick" data-more="" {...(rest ? {} : { 'data-rest': '' })} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Fewer' : `${rest} more`}</button>
    </nav></div>
  )
}

/** The same as a menu: one opens alone; with some picked, another is added to them or taken back. */
export function PickMenu({ scope, widgets, picked }: { scope: Scope; widgets: readonly Widget[]; picked: readonly Widget[] }) {
  const on = picked.map(w => w.id), href = (only: string[]) => scopeAddress({ ...scope, only: only.length === widgets.length ? [] : only })
  return (
    <div className="lf-which">
      <a href={href([])} {...(on.length ? {} : { 'aria-current': 'true' as const })}>All of them<b>{widgets.length}</b></a>
      {widgets.map(w => {
        const is = on.includes(w.id), tone = inRed(w) ? 'bad' : w.tone
        return (
          <div key={w.id}>
            <a href={href([w.id])} {...(is ? { 'aria-current': 'true' as const } : {})}>{w.name}<b {...(tone ? { 'data-tone': tone } : {})}>{w.value}</b></a>
            {on.length ? <a data-stay="" className="lf-too" href={href(is ? on.filter(x => x !== w.id) : [...on, w.id])} title={is ? `Show the page without ${w.name}` : `Show ${w.name} too`} aria-label={is ? `Show the page without ${w.name}` : `Show ${w.name} too`}>{is ? '−' : '+'}</a> : null}
          </div>
        )
      })}
    </div>
  )
}
