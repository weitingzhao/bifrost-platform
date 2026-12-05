import type { LinePlanView, LinesPlanView, PlanBar, PlanDay, PlanItem, PlanView } from './planView'

/*
 * The plan blocks drawn for a person (line-plan, lines-plan): the goal first in large type, one bar of the items by
 * state with the ledger's done share beside it, then the items grouped by state. Every number is the block's (the
 * ledger's); this file lays them out and divides only to size a bar.
 */

function Bar({ bar, compact = false }: { bar: PlanBar; compact?: boolean }) {
  const total = bar.segs.reduce((n, s) => n + s.count, 0)
  return (
    <div className={compact ? 'plan-bar plan-bar-compact' : 'plan-bar'}>
      <div className="plan-bar-track" role="img" aria-label={bar.segs.map(s => `${s.count} ${s.label}`).join(', ') || 'no items'}>
        {bar.segs.map(s => (
          <span key={s.state} className="plan-seg" data-state={s.state} style={{ flexGrow: s.count, flexBasis: 0 }} title={`${s.count} ${s.label}`}>
            {!compact && total > 0 && s.count / total >= 0.08 ? s.count : null}
          </span>
        ))}
      </div>
      {compact ? null : (
        <ul className="plan-legend">
          {bar.segs.map(s => (
            <li key={s.state}><span className="plan-dot" data-state={s.state} />{s.label} <b>{s.count}</b></li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Percent({ bar }: { bar: PlanBar }) {
  return (
    <div className="plan-pct">
      <span className="plan-pct-num">{bar.percent == null ? '–' : `${bar.percent}%`}</span>
      <span className="plan-pct-of">{bar.percent == null ? 'done share not served' : `done · ${bar.percentOf}`}</span>
    </div>
  )
}

function Commits({ bar }: { bar: PlanBar }) {
  if (!bar.commits) return null
  return (
    <p className="plan-commits" title="Counted apart from the done share: every commit the items name, and how many have reached PROD">
      <b>{bar.commits.done}</b> / {bar.commits.total} commits on PROD <span className="plan-aside">· a different count from the done share</span>
    </p>
  )
}

function Days({ daily }: { daily: { days: PlanDay[]; note: string } }) {
  // The why is in the block's notes under the drawing; here only that it is missing.
  if (!daily.days.length) return <p className="plan-days-none">Each day's moves: not measured (why below)</p>
  const top = Math.max(1, ...daily.days.map(d => d.commits))
  return (
    <div className="plan-days">
      <div className="plan-days-head">Each day <span className="plan-aside">commits reached PROD · items done · versions written</span></div>
      <ol className="plan-days-row">
        {daily.days.map(d => (
          <li key={d.day} title={`${d.day}: ${d.commits} commits reached PROD · ${d.done} items done · ${d.written} ledger versions written`}>
            <span className="plan-day-bar"><span style={{ height: `${(d.commits / top) * 100}%` }} /></span>
            <span className="plan-day-n">{d.commits}</span>
            <span className="plan-day-sub">{d.done ? `✓${d.done}` : ' '}{d.written ? ` ✎${d.written}` : ''}</span>
            <span className="plan-day-date">{d.day.slice(5)}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

function Item({ it, group }: { it: PlanItem; group: string }) {
  const p = it.progress
  return (
    <li className="plan-item" data-group={group}>
      <div className="plan-item-main">
        <span className="plan-item-title">{it.title}</span>
        <span className="plan-item-key">{it.work.length ? it.work.join(', ') : it.id}</span>
        {it.wait ? (
          <span className="plan-item-wait" data-tone={it.red ? 'down' : undefined}>
            {it.wait}{it.waitSub ? <span className="plan-aside"> · {it.waitSub}</span> : null}
          </span>
        ) : null}
      </div>
      <div className="plan-item-side">
        {p ? (
          <span className="plan-mini" title={`${p.done} of ${p.total} commits on PROD`}>
            <span className="plan-mini-track"><span style={{ width: `${(p.done / p.total) * 100}%` }} /></span>
            <span className="plan-mini-n">{p.done}/{p.total}</span>
          </span>
        ) : null}
        {it.changed ? <span className="plan-item-changed" {...(it.changedTitle ? { title: it.changedTitle } : {})}>{it.changed}</span> : null}
      </div>
    </li>
  )
}

function LinePlan({ v }: { v: LinePlanView }) {
  return (
    <div className="plan">
      <div className="plan-goal">
        <span className="plan-goal-tag">Goal · the line's own words</span>
        <p className="plan-goal-text">{v.goal ?? 'No goal written in the ledger'}</p>
      </div>
      {v.standards.length ? (
        <ul className="plan-standards">
          {v.standards.map(s => (
            <li key={s.id} data-status={s.status ?? 'unknown'} title={`${s.id} ${s.title}`}><b>{s.id}</b> {s.text}</li>
          ))}
        </ul>
      ) : null}
      <div className="plan-progress">
        <Percent bar={v.bar} />
        <Bar bar={v.bar} />
      </div>
      <Commits bar={v.bar} />
      <Days daily={v.daily} />
      {v.groups.map(g => (
        <section key={g.key} className="plan-group" data-group={g.key}>
          <h3><span className="plan-dot" data-state={g.key} />{g.label} <span className="plan-group-n">{g.items.length}</span></h3>
          <ul>{g.items.map(it => <Item key={it.id + it.title} it={it} group={g.key} />)}</ul>
        </section>
      ))}
    </div>
  )
}

function LinesPlan({ v }: { v: LinesPlanView }) {
  return (
    <div className="plan">
      <div className="plan-goal">
        <span className="plan-goal-tag">Project goal</span>
        <p className={v.goal ? 'plan-goal-text' : 'plan-goal-text plan-goal-none'}>{v.goal ?? 'None in the ledger'}</p>
      </div>
      <div className="plan-progress">
        <Percent bar={v.total} />
        <Bar bar={v.total} />
      </div>
      <Commits bar={v.total} />
      {v.daily ? <Days daily={v.daily} /> : null}
      <ul className="plan-lines">
        {v.lines.map(l => (
          <li key={l.id}>
            <a href={l.href} className="plan-line">
              <span className="plan-line-head"><b>{l.id}</b><span className="plan-line-pct">{l.bar.percent == null ? '–' : `${l.bar.percent}%`}</span></span>
              <span className="plan-line-goal">{l.goal ?? 'no goal written'}</span>
              <Bar bar={l.bar} compact />
              {l.headline ? <span className="plan-aside plan-line-lead">leads with: {l.headline}</span> : null}
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function PlanDrawing({ plan }: { plan: PlanView }) {
  return plan.kind === 'line' ? <LinePlan v={plan} /> : <LinesPlan v={plan} />
}
