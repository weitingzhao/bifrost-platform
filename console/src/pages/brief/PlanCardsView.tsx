import type { SyntheticEvent } from 'react'
import { CardGrid } from './cards/Cards'
import type { BriefCards } from './briefCards'
import { type BriefSpec, PLAN_ORDERS, briefHash } from './briefSpec'
import type { LinePlanView } from './planView'
import { AUDIT_ORDERS, auditHref } from './auditBlocks'

/*
 * A plan's cards, and the range they count: the line's goals and the rounds of the goal shown, each a pill that keeps
 * the address (its preset or cards) and changes only the scope (plan-page-story step 2: the goal and round are the
 * whole page's range, not blocks). The pills sit in the page head; every card says its own scope, and a block that
 * reads no narrower one says whole line.
 */

export function PlanScope({ spec, view: v }: { spec: BriefSpec; view: LinePlanView }) {
  const to = (goal: string | null, round: string | null) => briefHash({ ...spec, goal, round })
  const goalNow = v.goalShown?.id ?? null
  const rounds = v.rounds?.cards ?? []
  // What is done sits apart from what is going on (LANE-PLAN-ARCHIVE-FOLD): closed goals and past rounds go under
  // Earlier, as the ledger reads them (closed, archived, past); the page judges none itself.
  const goalsOpen = v.goals.filter(g => !g.closed), goalsDone = v.goals.filter(g => g.closed)
  const roundOf = (c: (typeof rounds)[number]) => ({ id: c.when === 'next' ? 'next' : c.id, current: v.rounds?.picked === c.id || (c.when === 'next' && v.rounds?.picked === 'next') })
  const roundsDone = rounds.filter(c => c.when === 'past')
  return (
    <span className="plan-cards-scope">
      <nav className="plan-cards-pills" aria-label="Goal">
        <a href={to(null, null)} {...(goalNow == null ? { 'aria-current': 'page' as const } : {})}>Whole line</a>
        <Earlier label="Earlier goals" items={goalsDone.map(g => ({ key: g.id, text: g.id, title: g.title, href: to(g.id, null), current: goalNow === g.id }))} />
        {goalsOpen.map(g => <a key={g.id} href={to(g.id, null)} title={g.title} {...(goalNow === g.id ? { 'aria-current': 'page' as const } : {})}>{g.id}</a>)}
      </nav>
      {rounds.length ? (
        <nav className="plan-cards-pills" aria-label="Round">
          <Earlier label="Earlier rounds" items={roundsDone.map(c => ({ key: c.id, text: c.id, title: c.title, href: to(goalNow, c.id), current: roundOf(c).current }))} />
          {rounds.filter(c => c.when !== 'past').map(c => {
            const { id, current } = roundOf(c)
            return <a key={c.id} href={to(goalNow, id)} title={c.title} {...(current ? { 'aria-current': 'page' as const } : {})}>{c.when === 'next' ? 'Next' : c.when === 'now' ? `${c.id} now` : c.id}</a>
          })}
        </nav>
      ) : null}
      {/* One order for the whole page (impl-brief §3): every block that lists items follows it; the fixed ones say so. */}
      <nav className="plan-cards-pills" aria-label="Order" data-testid="plan-order">
        <span className="plan-cards-pills-l">Order</span>
        {PLAN_ORDERS.map(o => <a key={o} href={briefHash({ ...spec, order: o })} {...(spec.order === o ? { 'aria-current': 'page' as const } : {})}>{o}</a>)}
      </nav>
      {/* The goal's own sentence under the bar once one is picked (design review 12-06 A5: the scope layer's one line). */}
      {goalNow ? <span className="plan-cards-goal" data-testid="plan-goal-line">{v.goals.find(g => g.id === goalNow)?.title ?? ''}</span> : null}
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

export function PlanCardsView({ value }: { value: BriefCards }) {
  return (
    <section className="plan-cards" aria-label={`${value.view?.line ?? 'page'}: one card per block`} data-testid="plan-cards">
      <CardGrid cards={value.cards} />
    </section>
  )
}
