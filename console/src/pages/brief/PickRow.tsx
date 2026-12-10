import { type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { type Scope, scopeAddress } from './scope'
import { countOf, totalOf } from './scopeClasses'
import { textOf } from './scopeWidgets'
import { type Widget, inRed } from './widgets/widget'

/** What a widget puts into its class's number: so many, or so many of so many; nothing for one that counts none. */
const partOf = (w: Widget): string => { const t = totalOf(w.kind, [w]), c = countOf(w); return w.kind === 'health' ? (t ? textOf(t) : w.met === null ? '–' : '') : !c ? '' : c.of == null ? String(c.n) : `${c.n}/${c.of}` }

const LINES = 2, GAP = 6
/** How many of the row's things stand in its two lines, with room kept for the one that says how many more; all of them
 *  when they do. Those that do not stay measurable and unseen. */
function useFit(row: RefObject<HTMLElement | null>, key: string): number {
  const [fit, setFit] = useState(Infinity)
  useLayoutEffect(() => {
    const r = row.current
    if (!r) return
    const measure = () => {
      const all = [...r.querySelectorAll<HTMLElement>('[data-pick]')].map(x => x.offsetWidth), room = r.clientWidth
      if (!room) return
      const lines = (ws: readonly number[]) => ws.reduce<[number, number]>(([n, at], w) => (at + w > room && at ? [n + 1, w + GAP] : [n, at + w + GAP]), [1, 0])[0]
      const more = r.querySelector<HTMLElement>('[data-more]')?.offsetWidth ?? 80
      let n = all.length
      if (lines(all) > LINES) while (n > 1 && lines([...all.slice(0, n), more]) > LINES) n--
      setFit(n)
    }
    measure()
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(r)
    return () => ro?.disconnect()
  }, [row, key])
  return fit
}

/** The third row: which widgets. With all of them shown, one picked is shown alone; another is added, one picked already
 *  is taken back, and with none left all are shown. Each says what it puts into the number above, which is of those
 *  picked; how the page is kept is not touched. Two lines of it stand, and the rest open from the last. */
export function PickRow({ scope, widgets, picked, sum }: { scope: Scope; widgets: readonly Widget[]; picked: readonly Widget[]; /** What all of them come to. */ sum: string }) {
  const row = useRef<HTMLElement>(null)
  const [open, setOpen] = useState(false)
  const on = picked.map(w => w.id)
  const fit = useFit(row, widgets.map(w => w.name + partOf(w)).join('|') + sum)
  const rest = Math.max(0, widgets.length + 1 - fit)
  // One that is picked is always in sight.
  const all = open || widgets.some((w, i) => i + 1 >= fit && on.includes(w.id))
  const href = (only: string[]) => scopeAddress({ ...scope, only: only.length === widgets.length ? [] : only })
  return (
    <div className="lf-pickrow"><span>Widgets</span><nav className="lf-picks" ref={row} aria-label="Widgets shown" data-testid="lf-picks" data-picked={on.join() || undefined}>
      <a className="lf-pick" data-pick="all" href={href([])} {...(on.length ? {} : { 'aria-current': 'true' as const })}>All{sum ? <b>{sum}</b> : null}</a>
      {widgets.map((w, i) => {
        const is = on.includes(w.id), tone = inRed(w) ? 'bad' : totalOf(w.kind, [w])?.tone ?? w.tone, part = partOf(w)
        return <a key={w.id} className="lf-pick" data-pick={w.id} {...(!all && i + 1 >= fit ? { 'data-rest': '' } : {})} href={href(is ? on.filter(x => x !== w.id) : [...on, w.id])} title={is ? `Show the page without ${w.name}` : on.length ? `Show ${w.name} too` : `Show ${w.name} alone`} {...(is ? { 'aria-current': 'true' as const } : {})}>{w.name}{part ? <b {...(tone ? { 'data-tone': tone } : {})}>{part}</b> : w.dark ? <small>not read</small> : null}</a>
      })}
      <button type="button" className="lf-pick" data-more="" {...(rest ? {} : { 'data-rest': '' })} aria-expanded={all} onClick={() => setOpen(!all)} disabled={all && !open}>{all ? 'Fewer' : `${rest} more`}</button>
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
