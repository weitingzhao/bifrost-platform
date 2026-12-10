import { type FormEvent, type RefObject, useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { type Scope, scopeAddress, textAddress } from './scope'
import { DOMAINS, onMap } from './scopeDomains'
import { OWN_PREFIX, ownKey } from '@/api/briefPages'
import { useDismiss } from './SummaryEditor'
import type { UserPages } from './useBriefPages'
import './scope.css'

/*
 * The first row: whose. All, the domains, then the summaries a person made. Choosing one keeps the class; no number
 * stands here, as a domain's would be five, and a red dot says something of theirs is in the red.
 */

function NewSummary({ user, named = false }: { user: UserPages; /** In words: in a list. */ named?: boolean }) {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const ref = useDismiss(open, () => setOpen(false))
  const create = (e: FormEvent) => {
    e.preventDefault()
    const t = title.trim()
    if (!t) return
    const k = ownKey(t, Object.keys(user.pages))
    user.save(k, { title: t, blocks: [] })
    setTitle(''); setOpen(false)
    window.location.hash = `#brief?page=${k}`
  }
  return (
    <div className="lf-new" ref={ref}>
      <button type="button" className="lf-whose-a" aria-expanded={open} aria-label="New summary of your own" title="Make a summary of your own" onClick={() => setOpen(o => !o)}><Plus aria-hidden="true" />{named ? 'New summary' : null}</button>
      {open ? <form className={`${named ? '' : 'sum-pop '}lf-new-form`} onSubmit={create}><input autoFocus type="text" maxLength={60} placeholder="New summary: its name" aria-label="Name of a new summary" value={title} onChange={e => setTitle(e.target.value)} /><button type="submit" className="sum-btn" disabled={!title.trim()}>Create</button></form> : null}
    </div>
  )
}

type Whose = {
  /** The choice the page shows; null on a page that is none of the lobby's. */
  scope: Scope | null
  /** The own summary it shows. */
  page?: string | null
  /** The domains with something in the red; null: all of them. */
  red?: ReadonlySet<string | null>
  user: UserPages
  /** The text an agent reads is open: a choice stays in it. */
  text?: boolean
}
/** The choices themselves. */
function Choices({ scope, page, red, user, text }: Whose) {
  const href = (dom: string | null) => { const to: Scope = scope ? { ...scope, dom, only: [] } : { kind: 'now', dom, every: true }; return text ? textAddress(to) : scopeAddress(to) }
  const own = Object.entries(user.pages).filter(([k]) => k.startsWith(OWN_PREFIX))
  const choice = (id: string | null, name: string) => (
    <a key={id ?? 'all'} className="lf-whose-a" data-whose={id ?? 'all'} href={href(id)} title={onMap(id) ?? undefined} {...(!page && scope && scope.dom === id ? { 'aria-current': 'page' as const } : {})}>{name}{id && red?.has(id) ? <span className="lf-dot" title="Something here is stopped, late or broken" /> : null}</a>
  )
  return (
    <>
      {choice(null, 'All')}
      {DOMAINS.map(d => choice(d.id, d.name))}
      {own.length ? <i aria-hidden="true" /> : null}
      {own.map(([k, p]) => <a key={k} className="lf-whose-a" data-whose={k} href={`#brief?page=${k}`} title="A summary of your own" {...(page === k ? { 'aria-current': 'page' as const } : {})}>{p.title || k}</a>)}
    </>
  )
}

/** They and a new one, as a menu's list. */
export function WhoseList(of: Whose) {
  return <div className="lf-doms"><Choices {...of} /><NewSummary user={of.user} named /></div>
}

/** The chosen one is brought into the width of a row that scrolls sideways, the page itself not moved. */
export function useInSight(row: RefObject<HTMLElement | null>, at: unknown): void {
  useEffect(() => {
    const r = row.current, x = r?.querySelector<HTMLElement>('[aria-current]')
    if (r && x && (x.offsetLeft < r.scrollLeft || x.offsetLeft + x.offsetWidth > r.scrollLeft + r.clientWidth)) r.scrollLeft = x.offsetLeft - (r.clientWidth - x.offsetWidth) / 2
  }, [row, at])
}

export function WhoseRow(of: Whose) {
  const { scope, page } = of
  const row = useRef<HTMLDivElement>(null)
  const at = page ?? (scope ? scope.dom ?? '' : null)
  useInSight(row, at)
  return (
    <nav className="lf-whose" aria-label="Whose" data-testid="lf-whose">
      <div className="lf-whose-in" ref={row}>
        <Choices {...of} />
      </div>
      <NewSummary user={of.user} />
    </nav>
  )
}
