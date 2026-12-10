import { type ReactNode, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { Trust } from './trust'
import { type PageTrust, trustText } from './trustPage'
import './trust.css'

/*
 * How far a number can be trusted, said small: four bars in a widget's corner and one number in the top bar, a click on
 * either opening the rest. Out of the layout's flow: nothing moves for it.
 */

/** A button and the small window it opens under itself, above the page. */
function Opens({ className, label, children, window: inside }: { className: string; label: string; children: ReactNode; window: ReactNode }) {
  const at = useRef<HTMLButtonElement>(null), pop = useRef<HTMLDivElement>(null)
  const open = () => {
    const p = pop.current, r = at.current?.getBoundingClientRect()
    if (!p || !r) return
    p.style.top = `${Math.min(r.bottom + 6, innerHeight - 60)}px`
    p.style.left = `${Math.max(12, Math.min(r.left, innerWidth - 302))}px`
    p.togglePopover?.()
  }
  return (
    <>
      <button type="button" ref={at} className={`tr ${className}`} title={label} aria-label={label} aria-haspopup="dialog" draggable={false} onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); open() }}>{children}</button>
      {createPortal(<div ref={pop} className="tr-pop" role="dialog" aria-label={label} {...{ popover: 'auto' }}>{inside}</div>, document.body)}
    </>
  )
}
const Row = ({ a, b, small }: { a: string; b: string; small?: number }) => <div><span>{a}{small == null ? null : <small>{small}</small>}</span><span>{b}</span></div>

/** A widget's: four bars, one for each yes. */
export function TrustMark({ trust: t, name }: { trust: Trust; name: string }) {
  const label = t.wrong ? `Trust: wrong, ${name}` : `Trust ${t.score}%, ${name}`
  return (
    <Opens className="tr-card" label={label} window={<><h5><span>Trust</span><span>{t.wrong ? 'Wrong' : `${t.score}%`}</span></h5><p>{name}</p>{t.answers.map(a => <Row key={a.q} a={a.q} b={a.yes === false && a.say !== 'Not read' && a.say !== 'No' ? `No, ${a.say}` : a.yes && a.say !== 'Yes' ? `Yes, ${a.say}` : a.say} />)}</>}>
      {t.wrong ? <b>Wrong</b> : [0, 1, 2, 3].map(i => <i key={i} {...(i * 25 < t.score ? { 'data-on': '' } : {})} />)}
    </Opens>
  )
}

/** The page's: one number in the top bar. */
export function TrustTop({ trust: t }: { trust: PageTrust }) {
  const said = trustText(t)
  return (
    <Opens className="tr-top" label={`Trust ${said}`} window={<><h5><span>Trust</span><span>{said}</span></h5><p>{t.faults.length ? t.faults.slice(0, 3).join('; ') : `${t.n} widget${t.n === 1 ? '' : 's'}, ${t.whole} at 100%, ${t.wrong} wrong`}</p>{t.by.map(k => <Row key={k.kind} a={k.name} small={k.n} b={k.n ? `${k.score}%` : '–'} />)}</>}>
      Trust {t.faults.length ? <b>Wrong</b> : said}
    </Opens>
  )
}
