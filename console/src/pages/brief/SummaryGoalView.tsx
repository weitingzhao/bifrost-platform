import type { SummaryGoal } from './summaryGoal'

/** A summary's opening (BRIEF-SPEC 5q): Goal, Now, Gap, Progress, then each widget short of its goal, furthest first. */
export function SummaryGoalView({ s }: { s: SummaryGoal }) {
  const tail = [
    s.met.length ? { label: 'At goal', items: s.met.map(r => ({ text: `${r.name} ${r.now}`, href: r.href, title: r.goal })) } : null,
    s.counted.length ? { label: 'Counted above already', items: s.counted.map(n => ({ text: n, href: undefined, title: undefined })) } : null,
    s.noGoal.length ? { label: 'No goal set', items: s.noGoal.map(n => ({ text: n, href: undefined, title: undefined })) } : null,
    s.reading.length ? { label: 'Still reading', items: s.reading.map(n => ({ text: n, href: undefined, title: undefined })) } : null,
  ].filter(x => x != null)
  return (
    <section className="summary-goal" aria-label="Goal, now, gap and progress" data-testid="summary-goal">
      <dl className="summary-goal-top">
        <div><dt>Goal</dt><dd>{s.goal}</dd></div>
        <div><dt>Now</dt><dd className="summary-goal-n" {...(s.tone ? { 'data-tone': s.tone } : {})}>{s.at} of {s.of}</dd><dd className="summary-goal-note">widgets at their goal</dd></div>
        <div><dt>Gap</dt><dd>{s.gap}</dd>{s.gapNote ? <dd className="summary-goal-note">{s.gapNote}</dd> : null}</div>
        <div><dt>Progress</dt><dd {...(s.progress === 'not kept' ? { 'data-none': '' } : {})}>{s.progress}</dd>{s.progressNote ? <dd className="summary-goal-note">{s.progressNote}</dd> : null}</div>
      </dl>
      {s.open.length ? (
        <table className="summary-goal-rows">
          <thead><tr><th scope="col">Widget</th><th scope="col">Goal</th><th scope="col">Now</th><th scope="col">Gap</th><th scope="col">Progress</th></tr></thead>
          <tbody>
            {s.open.map(r => (
              <tr key={r.id} data-row={r.id}>
                <th scope="row"><a href={r.href}>{r.name}</a></th>
                <td className="summary-goal-goal">{r.goal}</td>
                <td className="summary-goal-now" title={r.what} {...(r.tone ? { 'data-tone': r.tone } : {})}>{r.now}</td>
                <td className="summary-goal-gap">{r.state === 'unmeasured' ? '–' : r.gap}</td>
                <td className="summary-goal-moved" {...(r.moved ? { 'data-dir': r.moved.dir } : {})}>{r.moved ? `${r.moved.dir === 'up' ? '▲ ' : r.moved.dir === 'down' ? '▼ ' : ''}${r.moved.text}` : 'not kept'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {tail.map(t => (
        <p key={t.label} className="summary-goal-tail"><b>{t.label}</b> {t.items.map((x, i) => <span key={x.text}>{i ? ' · ' : ''}{x.href ? <a href={x.href} title={x.title}>{x.text}</a> : x.text}</span>)}</p>
      ))}
    </section>
  )
}
