import { type RefObject, useEffect, useRef } from 'react'
import { type Scope, scopeAddress } from './scope'
import { countOf, totalOf } from './scopeClasses'
import { textOf } from './scopeWidgets'
import type { Widget } from './widgets/widget'

/** What a widget puts into its class's number: so many, or so many of so many; nothing for one that counts none. */
const partOf = (w: Widget): string => { const t = totalOf(w.kind, [w]), c = countOf(w); return w.kind === 'health' ? (t ? textOf(t) : w.met === null ? '–' : '') : !c ? '' : c.of == null ? String(c.n) : `${c.n}/${c.of}` }

/** Says which ends of a row that scrolls have more beyond them (data-more="start end"), for the fade there. */
function useMoreBeside(row: RefObject<HTMLElement | null>, key: string) {
  useEffect(() => {
    const r = row.current
    if (!r) return
    const say = () => { r.dataset.more = [r.scrollLeft > 2 ? 'start' : '', r.scrollLeft + r.clientWidth < r.scrollWidth - 2 ? 'end' : ''].filter(Boolean).join(' ') }
    say()
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(say)
    ro?.observe(r)
    r.addEventListener('scroll', say, { passive: true })
    return () => { ro?.disconnect(); r.removeEventListener('scroll', say) }
  }, [row, key])
}

/** The third row: which widgets. With all of them shown, one picked is shown alone; another is added, one picked already
 *  is taken back, and with none left all are shown. Each says what it puts into the number above, which is of those
 *  picked; how the page is kept is not touched. */
export function PickRow({ scope, widgets, picked, sum }: { scope: Scope; widgets: readonly Widget[]; picked: readonly Widget[]; /** What all of them come to. */ sum: string }) {
  const row = useRef<HTMLElement>(null)
  const on = picked.map(w => w.id), key = on.join()
  useMoreBeside(row, widgets.map(w => w.id + partOf(w)).join())
  // The first picked is brought into the row's width.
  useEffect(() => {
    const r = row.current, x = r?.querySelector<HTMLElement>('[aria-current]')
    if (!r || !x) return
    const a = x.getBoundingClientRect(), b = r.getBoundingClientRect()
    if (a.left < b.left || a.right > b.right) r.scrollLeft += a.left - b.left - 64
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on arriving at the page, not at each pick
  }, [scope.kind, scope.dom, scope.every])
  const href = (only: string[]) => scopeAddress({ ...scope, only: only.length === widgets.length ? [] : only })
  return (
    <nav className="lf-picks" ref={row} aria-label="Widgets shown" data-testid="lf-picks" data-picked={key || undefined}>
      <a className="lf-pick" data-pick="all" href={href([])} {...(on.length ? {} : { 'aria-current': 'true' as const })}>All{sum ? <b>{sum}</b> : null}</a>
      {widgets.map(w => {
        const is = on.includes(w.id), tone = totalOf(w.kind, [w])?.tone ?? w.tone
        return <a key={w.id} className="lf-pick" data-pick={w.id} href={href(is ? on.filter(x => x !== w.id) : [...on, w.id])} title={is ? `Show the page without ${w.name}` : on.length ? `Show ${w.name} too` : `Show ${w.name} alone`} {...(is ? { 'aria-current': 'true' as const } : {})}>{w.name}{w.dark && !partOf(w) ? <small>not read</small> : partOf(w) ? <b {...(tone ? { 'data-tone': tone } : {})}>{partOf(w)}</b> : null}</a>
      })}
    </nav>
  )
}
