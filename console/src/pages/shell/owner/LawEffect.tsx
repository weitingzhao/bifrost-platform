import type { LawEffect as Effect } from '@/api/ownerIssues'
import { NO_ENGINE_READ, useOwnerIssues } from './OwnerIssues'

/** One line over the laws' effects: how many laws answer issues and how they went. */
export function effectLine(effects: readonly Effect[]): string {
  if (effects.length === 0) return 'No issue names a law yet.'
  const n = (v: string) => effects.filter(e => e.verdict === v).length
  return `${effects.length} laws answer issues · not said again ${n('not said again')} · eased ${n('eased')} · not eased ${n('not eased')} · too early ${n('too early')} · no law time ${n('no law time')}`
}

const perWeek = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : '—')

/**
 * Command → Law effect: whether the complaints under each law eased after it went in force (ISSUE-79), in a place
 * of its own, apart from the laws and from the issues: a law
 * never names an issue; each issue names the laws that answer it, and the platform groups them (by_law).
 */
/** Whether the law eased what it was made for: eased and gone are good, not eased is the one to look at. */
const VERDICT_COLOR: Record<string, string> = { eased: 'var(--color-lamp-green, var(--primary))', 'not said again': 'var(--color-lamp-green, var(--primary))', 'not eased': 'var(--color-danger)' }

export function LawEffect() {
  const { q, viaEngine, loading } = useOwnerIssues()
  if (viaEngine) return <p className="m-0 text-sm text-muted-foreground" data-law-effect="no-engine-read">{NO_ENGINE_READ}</p>
  if (loading) return <p className="m-0 text-sm text-muted-foreground">Reading the laws' effects…</p>
  if (q.isError || !q.data) {
    return <p className="m-0 text-sm text-muted-foreground" data-law-effect="unknown">{`The laws' effects could not be read${q.error instanceof Error ? `: ${q.error.message}` : ''}. Unknown.`}</p>
  }
  const effects = q.data.by_law
  return (
    <section className="flex min-w-0 flex-col gap-2" data-law-effect={effects.length}>
      <dl className="m-0 grid grid-cols-2 gap-2 sm:grid-cols-4" data-law-effect-line>{effectLine(effects).split(' · ').map(part => { const m = /^(.*?)\s*(\d[\d.]*)$/.exec(part) ?? /^(\d[\d.]*)\s+(.*)$/.exec(part); const [num, label] = m ? (/^\d/.test(m[1]) ? [m[1], m[2]] : [m[2], m[1]]) : ['', part]; return <div key={part} className="flex flex-col rounded-lg border border-[var(--card-border)] px-3 py-2"><dd className="m-0 text-lg font-semibold tabular-nums">{num}</dd><dt className="text-xs text-muted-foreground">{label}</dt></div> })}</dl>
      {effects.length > 0 && <ul className="m-0 flex list-none flex-col gap-2 p-0 sm:hidden" data-law-effect-cards>
        {effects.map(e => <li key={e.law} className="flex flex-col gap-1 rounded-lg border border-[var(--card-border)] bg-[var(--card-fill)] p-3">
          <span className="flex items-baseline justify-between gap-2">
            <span className="font-semibold">{e.law}</span>
            <span className="text-sm font-semibold" style={{ color: VERDICT_COLOR[e.verdict] ?? 'var(--muted-foreground)' }}>{e.verdict === 'too early' && e.days_after != null ? `too early (${e.days_after.toFixed(1)} of 7 days)` : e.verdict}</span>
          </span>
          <span className="text-xs text-muted-foreground">{e.verdict === 'no law time' ? `${e.times} times said` : `${e.times} times · ${perWeek(e.per_week_before)} → ${perWeek(e.per_week_after)} a week · said ${e.said_after} times after`}</span>
          <details className="text-xs"><summary className="min-h-9 cursor-pointer py-2 text-muted-foreground">{e.issues.length} issues</summary><span>{e.issues.join(', ')}</span></details>
        </li>)}
      </ul>}
      {effects.length > 0 ? (
        <div className="hidden min-w-0 overflow-x-auto sm:block">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="p-1">Law</th><th className="p-1">Issues</th><th className="p-1">Times said</th>
                <th className="p-1">Per week before</th><th className="p-1">Per week after</th><th className="p-1">Said after</th><th className="p-1">Verdict</th>
              </tr>
            </thead>
            <tbody>
              {effects.map(e => (
                <tr key={e.law} className="border-t align-top" data-effect={e.law}>
                  <td className="p-1 font-semibold">{e.law}</td>
                  <td className="p-1">{e.issues.join(', ')}</td>
                  <td className="p-1 tabular-nums">{e.times}</td>
                  <td className="p-1 tabular-nums">{e.verdict === 'no law time' ? '—' : perWeek(e.per_week_before)}</td>
                  <td className="p-1 tabular-nums">{e.verdict === 'no law time' ? '—' : perWeek(e.per_week_after)}</td>
                  <td className="p-1 tabular-nums">{e.verdict === 'no law time' ? '—' : e.said_after}</td>
                  <td className="p-1">{e.verdict === 'too early' && e.days_after != null ? `too early (${e.days_after.toFixed(1)} of 7 days)` : e.verdict}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  )
}
