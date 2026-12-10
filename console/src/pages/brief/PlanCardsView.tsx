import { sizePage } from '@/api/briefSizes'
import { useCardSizes } from './cards/useCardSizes'
import type { CardArrange } from '../../sdk/drag'
import type { Arrangement } from '../../sdk/arrangement'
import type { SyntheticEvent } from 'react'
import { type CardOpening, CardGrid } from './cards/Cards'
import type { BriefCards } from './briefCards'
import { type BriefSpec, PLAN_ORDERS, briefHash } from './briefSpec'
import type { LinePlanView } from './planView'
import { AUDIT_ORDERS, auditHref } from './auditBlocks'

/*
 * A plan's cards, and the range they count: the line's rounds, each a pill that keeps the address (its preset or
 * cards) and changes only the scope (plan-page-story step 2: the round is the whole page's range, not a block). The pills sit in the page head; every card says its own scope, and a block that
 * reads no narrower one says whole line.
 */

export function PlanScope({ spec, view: v }: { spec: BriefSpec; view: LinePlanView }) {
  const to = (goal: string | null, round: string | null) => briefHash({ ...spec, goal, round })
  const rounds = v.rounds?.cards ?? []
  // What is done sits apart from what is going on (LANE-PLAN-ARCHIVE-FOLD): past rounds go under Earlier, as the ledger
  // reads them; the page judges none itself.
  const roundOf = (c: (typeof rounds)[number]) => ({ id: c.when === 'next' ? 'next' : c.id, current: v.rounds?.picked === c.id || (c.when === 'next' && v.rounds?.picked === 'next') })
  const roundsDone = rounds.filter(c => c.when === 'past')
  // The picked round's title in words beside its pill (mockup v4, 8-4-cadence/I1: "R6 · 先提效…"); before this it showed
  // on hover only. The ledger's title as served, cut at 60 characters, whole on hover.
  const picked = rounds.find(c => roundOf(c).current)
  const head = picked?.title?.trim() ? `${picked.when === 'next' ? 'Next' : picked.id} · ${picked.title.trim()}` : null
  return (
    <span className="plan-cards-scope">
      {rounds.length ? (
        <nav className="plan-cards-pills" aria-label="Round">
          <Earlier label="Earlier rounds" items={roundsDone.map(c => ({ key: c.id, text: c.id, title: c.title, href: to(null, c.id), current: roundOf(c).current }))} />
          {rounds.filter(c => c.when !== 'past').map(c => {
            const { id, current } = roundOf(c)
            return <a key={c.id} href={to(null, id)} title={c.title} {...(current ? { 'aria-current': 'page' as const } : {})}>{c.when === 'next' ? 'Next' : c.when === 'now' ? `${c.id} now` : c.id}</a>
          })}
        </nav>
      ) : null}
      {head ? <span className="plan-cards-pills-l" data-testid="plan-round-title" title={head}>{head.length > 60 ? `${head.slice(0, 59)}…` : head}</span> : null}
      {/* One order for the whole page (impl-brief §3): every block that lists items follows it; the fixed ones say so. */}
      <nav className="plan-cards-pills" aria-label="Order" data-testid="plan-order">
        <span className="plan-cards-pills-l">Order</span>
        {PLAN_ORDERS.map(o => <a key={o} href={briefHash({ ...spec, order: o })} {...(spec.order === o ? { 'aria-current': 'page' as const } : {})}>{o}</a>)}
      </nav>
      {/* The line's goals are a block of their own (plan-goals), a card on the page; they are not a range to pick. */}
    </span>
  )
}

/** Earlier (n) ▾: what is done, one pick away; nothing drawn when there is none. The picked one inside marks the pill. */
/** An open menu that would run past the viewport's right edge moves left by as much, 12 px from the edge (PROD 12-06
 *  13:57 CT, 390 px: the Earlier pill sat at 178 px and its menu ran to 477). */
function keepInView(e: SyntheticEvent<HTMLDetailsElement>) {
  const d = e.currentTarget
  const menu = d.querySelector<HTMLElement>('.plan-cards-earlier-menu')
  if (!menu) return
  menu.style.left = ''
  if (!d.open) return
  const over = menu.getBoundingClientRect().right - (window.innerWidth - 12)
  if (over > 0) menu.style.left = `${-Math.min(over, d.getBoundingClientRect().left - 12)}px`
}

export function Earlier({ label, items, word = 'Earlier' }: { label: string; items: { key: string; text: string; title: string; href: string; current: boolean }[]; /** The pill's word (Earlier; Line on the audit page). */ word?: string }) {
  if (!items.length) return null
  const picked = items.find(i => i.current)
  return (
    <details className="plan-cards-earlier" data-testid="plan-earlier" onToggle={keepInView}>
      <summary aria-label={`${label}: ${items.length}`} {...(picked ? { 'aria-current': 'page' as const } : {})}>{picked ? `${picked.text} · ` : ''}{word} ({items.length}) ▾</summary>
      <span className="plan-cards-earlier-menu" role="menu">
        {items.map(i => <a key={i.key} role="menuitem" href={i.href} title={i.title} {...(i.current ? { 'aria-current': 'page' as const } : {})}><b>{i.text}</b> {i.title}</a>)}
      </span>
    </details>
  )
}

/** The audit page's menu (preset=verify): Scope, all lines or one, and Order, by date or by line; its State sits on the
 *  Verified card's filters. The lines are those the ledger serves; the page names none itself. */
export function AuditScope({ spec, lines }: { spec: BriefSpec; lines: string[] }) {
  return (
    <span className="plan-cards-scope">
      <nav className="plan-cards-pills" aria-label="Scope">
        <span className="plan-cards-pills-l">Scope</span>
        <a href={auditHref(spec, { line: null })} {...(spec.line == null ? { 'aria-current': 'page' as const } : {})}>All lines</a>
        <Earlier label="Lines" word="Line" items={lines.map(l => ({ key: l, text: l, title: `only ${l}`, href: auditHref(spec, { line: l }), current: spec.line === l }))} />
      </nav>
      <nav className="plan-cards-pills" aria-label="Order" data-testid="audit-order">
        <span className="plan-cards-pills-l">Order</span>
        {AUDIT_ORDERS.map(o => <a key={o} href={auditHref(spec, { order: o })} {...(spec.auditOrder === o ? { 'aria-current': 'page' as const } : {})}>{o}</a>)}
      </nav>
    </span>
  )
}

/** The cards; the rounds and the order are Delivered's own controls (Owner 12-06: they choose what it counts and how it
 *  lists), so a page with Delivered draws them inside it, and a page without it keeps them in the head. */
/** only: one widget's id when the summary strip picked it; the grid then draws that card alone, across the row. */
/** opening: the page's cards open in place (open=); see CardGrid. */
/** keep: the page draws the summary strip, so every card keeps its cell (a tile always has its card below). */
export function PlanCardsView({ value, spec, only = null, opening = null, arrange, arrangement, keep = false }: { value: BriefCards; spec?: BriefSpec; only?: string | null; opening?: CardOpening | null; arrange?: CardArrange; arrangement?: Arrangement; keep?: boolean }) {
  const cards = only ? value.cards.filter(c => c.id === only) : value.cards
  // The user's sizes are kept per page (BRIEF-SPEC 5d): the preset, else the blocks the page names.
  const sizes = useCardSizes(sizePage(spec?.preset, spec?.blocks ?? value.cards.map(c => c.id)))
  const tools = spec && value.view && value.cards.some(c => c.id === 'plan-conclusion') ? { 'plan-conclusion': <PlanScope spec={spec} view={value.view} /> } : undefined
  return (
    <section className="plan-cards" aria-label={`${value.view?.line ?? 'page'}: one card per block`} data-testid="plan-cards">
      <CardGrid cards={cards.length ? cards : value.cards} tools={tools} one={!!only && cards.length === 1} opening={opening} keep={keep} sizes={sizes} {...(arrange && !only ? { arrange } : {})} {...(arrangement && !only ? { arrangement } : {})} />
    </section>
  )
}
