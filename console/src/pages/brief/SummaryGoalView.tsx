import type { ReactNode } from 'react'
import { GRADE_RULE } from './cards/cardTypes'
import type { GoalRow, SummaryGoal } from './summaryGoal'

const tone = (t: GoalRow['tone']) => (t ? { 'data-tone': t } : {})
function Moved({ m }: { m: GoalRow['moved'] }) {
  return <span {...(m && m.dir !== 'none' ? { 'data-dir': m.dir } : { 'data-none': '' })} title={m?.title ?? 'no earlier value kept yet'}>{m?.text ?? '–'}</span>
}

/** A summary's opening, or the lobby's (BRIEF-SPEC 5q): the number first (the share, then now over the goal), the goal
 *  in words after it, then the gap and what moved; a row per widget (or summary) in the same order, furthest first.
 *  tabs: the page's widget tabs, in the same frame, as the total is theirs; the rows then fold, each tab already saying
 *  its widget's share. alone: one tab is picked, so only the total and the tabs. */
export function SummaryGoalView({ s, tabs = null, alone = false }: { s: SummaryGoal; tabs?: ReactNode; alone?: boolean }) {
  const many = s.noun === 'summary' ? 'summaries' : 'widgets'
  const rows = [...s.open, ...s.met]
  const tail = [
    s.counted.length ? { label: 'Counted above already', text: s.counted.join(' · ') } : null,
    s.noGoal.length ? { label: 'No goal set', text: s.noGoal.join(' · ') } : null,
    s.without ? { label: 'No goal yet', text: `${s.without} more` } : null,
  ].filter(x => x != null)
  const table = rows.length ? (
    <table className="summary-goal-rows">
      <thead><tr><th scope="col">Now</th><th scope="col">{s.noun === 'summary' ? 'Summary' : 'Widget'}</th><th scope="col">Goal</th><th scope="col">Gap</th><th scope="col">Progress</th></tr></thead>
      <tbody>
        {rows.map(r => (
          <tr key={r.id} data-row={r.id}>
            <td className="summary-goal-now" title={r.what}><span className="summary-goal-pair"><b {...(r.state === 'unmeasured' ? { 'data-none': '' } : tone(r.tone))}>{r.pct}</b>{r.frac ? <span>{r.frac}</span> : null}</span></td>
            <th scope="row"><a href={r.href}>{r.name}</a></th>
            <td className="summary-goal-goal">{r.goal}</td>
            <td className="summary-goal-gap">{r.gap}</td>
            <td className="summary-goal-moved"><Moved m={r.moved} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  ) : null
  const notes = tail.map(t => <p key={t.label} className="summary-goal-tail"><b>{t.label}</b>{t.text}</p>)
  return (
    <section className="summary-goal" aria-label="Now, goal, gap and progress" data-testid="summary-goal">
      <dl className="summary-goal-top">
        <div className="summary-goal-n" title={!s.frac ? undefined : `${s.at} of ${s.of} ${many} at 100% (${GRADE_RULE})`}>
          <dt className="sr-only">Now</dt>
          <dd {...(!s.frac ? { 'data-none': '' } : tone(s.tone))}>{s.pct}</dd>{s.frac ? <dd className="summary-goal-frac">{s.frac}</dd> : null}
        </div>
        <div className="summary-goal-words"><dt>Goal</dt><dd {...(s.goal ? {} : { 'data-none': '' })}>{s.goal ?? 'No goal yet'}</dd></div>
        <div className="summary-goal-side"><dt>Gap</dt><dd>{s.gap}</dd></div>
        <div className="summary-goal-side"><dt>Progress</dt><dd><Moved m={s.moved} /></dd></div>
      </dl>
      {tabs}
      {s.reading.length ? <p className="summary-goal-tail"><b>Still reading</b>{s.reading.join(' · ')}</p> : null}
      {alone ? null : tabs ? (table ?? notes.length) ? <details className="summary-goal-more"><summary>Goal, gap and progress of each widget</summary>{table}{notes}</details> : null : <>{table}{notes}</>}
    </section>
  )
}
