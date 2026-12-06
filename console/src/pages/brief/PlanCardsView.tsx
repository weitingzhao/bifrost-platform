import { CardGrid } from './cards/Cards'
import type { BriefCards } from './briefCards'
import { type BriefSpec, PLAN_ORDERS, briefHash } from './briefSpec'
import type { LinePlanView } from './planView'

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
  return (
    <span className="plan-cards-scope">
      <nav className="plan-cards-pills" aria-label="Goal">
        <a href={to(null, null)} {...(goalNow == null ? { 'aria-current': 'page' as const } : {})}>Whole line</a>
        {v.goals.map(g => <a key={g.id} href={to(g.id, null)} title={g.title} {...(goalNow === g.id ? { 'aria-current': 'page' as const } : {})}>{g.id}</a>)}
      </nav>
      {rounds.length ? (
        <nav className="plan-cards-pills" aria-label="Round">
          {rounds.map(c => {
            const id = c.when === 'next' ? 'next' : c.id
            const current = v.rounds?.picked === c.id || (c.when === 'next' && v.rounds?.picked === 'next')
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

export function PlanCardsView({ value }: { value: BriefCards }) {
  return (
    <section className="plan-cards" aria-label={`${value.view?.line ?? 'page'}: one card per block`} data-testid="plan-cards">
      <CardGrid cards={value.cards} />
    </section>
  )
}
