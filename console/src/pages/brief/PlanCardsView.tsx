import { CardGrid } from './cards/Cards'
import type { BriefCards } from './briefCards'
import { type BriefSpec, briefHash } from './briefSpec'

/*
 * A plan's cards under one scope bar: the line, its goals and the rounds of the goal shown, each a pill that keeps
 * the address (its preset or cards) and changes only the scope (plan-page-story step 2: the goal and round are the
 * whole page's range, not blocks). Every card says its own scope; a block that reads no narrower one says whole line.
 */

const AT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' })

export function PlanCardsView({ spec, value }: { spec: BriefSpec; value: BriefCards }) {
  const v = value.view
  const to = (goal: string | null, round: string | null) => briefHash({ ...spec, goal, round })
  const goalNow = v.goalShown?.id ?? null
  const rounds = v.rounds?.cards ?? []
  return (
    <section className="plan-cards" aria-label={`${v.line}: plan, one card per block`} data-testid="plan-cards">
      <div className="plan-cards-scope">
        <h2>{v.line} · plan</h2>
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
        <span className="plan-cards-at">{spec.preset ? `preset ${spec.preset} · ` : ''}{AT.format(new Date())} CT</span>
      </div>
      <CardGrid cards={value.cards} />
    </section>
  )
}
