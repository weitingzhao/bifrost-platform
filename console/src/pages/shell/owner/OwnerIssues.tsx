import { shortActor } from '@/lib/delivery/releaseWindowWords'
import { useQuery } from '@tanstack/react-query'
import { engineQueryKey } from '@/api/engine'
import { useEngineLive } from '@/api/engineLive'
import { ENGINE_ISSUES_PATH, ENGINE_ISSUES_QUERY, engineIssuesOn, fetchOwnerIssues, type OwnerIssue, type OwnerIssuesAnswer } from '@/api/ownerIssues'

/** The ways an issue goes (LAW-1 七、八), in the order the page lists them. */
export const ISSUE_ACTIONS: ReadonlyArray<[string, string]> = [
  ['law-new', 'new law'],
  ['law-amend', 'amend a law'],
  ['enforce', 'law there, not enforced'],
  ['rule', "a domain's rule"],
  ['conflict', 'Owner decides'],
  ['drop', 'dropped'],
]

/** One line over the issues: how many, how they go, and how many came back after their law. */
export function issuesLine(a: OwnerIssuesAnswer): string {
  if (a.total === 0) return 'No issue recorded yet.'
  // Known ways in the page's order, then any way the platform counts that this list does not name, under its own key.
  const known = new Set(ISSUE_ACTIONS.map(([k]) => k))
  const ways = [...ISSUE_ACTIONS, ...Object.keys(a.by_action).filter(k => !known.has(k)).map(k => [k, k] as [string, string])]
    .filter(([k]) => (a.by_action[k] ?? 0) > 0).map(([k, label]) => `${label} ${a.by_action[k]}`)
  const said = a.issues.reduce((n, i) => n + i.times, 0)
  return `${a.total} issues from ${said} times he said them · ${ways.join(' · ')} · came back after their law: ${a.came_back_after_law}`
}

const day = (iso: string) => (iso ? iso.slice(0, 10) : '')

/** After the law: "—" while no law answers it; otherwise how many times he said it again. */
export function cameBack(i: OwnerIssue): string {
  if (i.said_after_law == null) return '—'
  return i.said_after_law === 0 ? 'not again' : `again ×${i.said_after_law}`
}

/**
 * The issues read once for both sections (Owner's issues, Law effect): through the engine where it lists
 * agents?read=owner-issues, the platform directly elsewhere. A failed read says why; never a quiet fall back.
 */
export function useOwnerIssues() {
  const engineLive = useEngineLive()
  const viaEngine = engineIssuesOn(engineLive.data)
  const q = useQuery({
    queryKey: viaEngine ? engineQueryKey(ENGINE_ISSUES_PATH, { ...ENGINE_ISSUES_QUERY }) : ['agentrt', 'owner-issues'],
    queryFn: ({ signal }) => fetchOwnerIssues(viaEngine, signal),
    refetchInterval: 60_000, retry: false, enabled: !engineLive.isLoading,
  })
  return { q, loading: engineLive.isLoading || q.isLoading }
}

/**
 * Command → Owner's issues: his complaints, pains and needs, apart from the laws (ISSUE-新).
 * Each issue is one thing he keeps saying, with his words, how often, where it goes, the laws that answer
 * it, and whether he said it again after them. Read directly (GET /api/v1/agentrt/owner-issues).
 */
export function OwnerIssues() {
  const { q, loading } = useOwnerIssues()
  if (loading) return <p className="m-0 text-sm text-muted-foreground">Reading the Owner's issues…</p>
  if (q.isError || !q.data) {
    return <p className="m-0 text-sm text-muted-foreground" data-owner-issues="unknown">{`The Owner's issues could not be read${q.error instanceof Error ? `: ${q.error.message}` : ''}. Unknown.`}</p>
  }
  const a = q.data
  return (
    <section className="flex min-w-0 flex-col gap-2" data-owner-issues={a.total}>
      <dl className="m-0 grid grid-cols-2 gap-2 sm:grid-cols-4" data-owner-issues-line>{issuesLine(a).split(' · ').map(part => { const m = /^(.*?)\s*(\d[\d.]*)$/.exec(part) ?? /^(\d[\d.]*)\s+(.*)$/.exec(part); const [num, label] = m ? (/^\d/.test(m[1]) ? [m[1], m[2]] : [m[2], m[1]]) : ['', part]; return <div key={part} className="flex flex-col rounded-lg border border-[var(--card-border)] px-3 py-2"><dd className="m-0 text-lg font-semibold tabular-nums">{num}</dd><dt className="text-xs text-muted-foreground">{label}</dt></div> })}</dl>
      {a.total > 0 && <ul className="m-0 flex list-none flex-col gap-2 p-0 sm:hidden" data-owner-issue-cards>
        {a.issues.map(i => <li key={i.issue} className="rounded-lg border border-[var(--card-border)] bg-[var(--card-fill)] p-3">
          <details>
            <summary className="flex min-h-11 cursor-pointer flex-col gap-1 py-1">
              <span className="font-semibold">{`${i.issue} ${i.title}`}</span>
              <span className="text-xs text-muted-foreground">{`${i.times} times · last ${day(i.last_at)} · ${ISSUE_ACTIONS.find(([k]) => k === i.action)?.[1] ?? i.action}${i.laws?.length ? ` · ${i.laws.join(', ')}` : ''}`}</span>
            </summary>
            <div className="flex flex-col gap-1 pt-2 text-xs">
              {(i.quotes ?? []).map((qt, k) => <q key={k} className="block text-muted-foreground">{qt}</q>)}
              <span>{i.detail}</span>
              {i.gap ? <span className="text-muted-foreground">{`Gap: ${i.gap}`}</span> : null}
              <span className="text-muted-foreground">{`Who acts: ${i.to ?? '—'} · status ${i.status} · after the law: ${cameBack(i)}`}</span>
              <span className="text-muted-foreground">{`v${i.version} by ${shortActor(i.by)} on ${day(i.at)}`}</span>
            </div>
          </details>
        </li>)}
      </ul>}
      {a.total > 0 ? (
        <div className="hidden min-w-0 overflow-x-auto sm:block">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="p-1">Issue</th><th className="p-1">Times</th><th className="p-1">Last said</th>
                <th className="p-1">Goes to</th><th className="p-1">Who acts</th><th className="p-1">Law</th><th className="p-1">Status</th><th className="p-1">After the law</th>
              </tr>
            </thead>
            <tbody>
              {a.issues.map(i => (
                <tr key={i.issue} className="border-t align-top" data-issue={i.issue}>
                  <td className="p-1">
                    <details>
                      <summary>{`${i.issue} ${i.title}`}</summary>
                      <div className="flex flex-col gap-1 py-1">
                        {(i.quotes ?? []).map((qt, k) => <q key={k} className="block text-muted-foreground">{qt}</q>)}
                        <span>{i.detail}</span>
                        {i.gap ? <span className="text-muted-foreground">{`Gap: ${i.gap}`}</span> : null}
                        <span className="text-muted-foreground">{`${i.kinds.join(', ')} · first ${day(i.first_at)} · ${i.evidence.length} messages · v${i.version} by ${shortActor(i.by)} on ${day(i.at)}`}</span>
                      </div>
                    </details>
                  </td>
                  <td className="p-1 tabular-nums">{i.times}</td>
                  <td className="p-1 tabular-nums">{day(i.last_at)}</td>
                  <td className="p-1">{ISSUE_ACTIONS.find(([k]) => k === i.action)?.[1] ?? i.action}</td>
                  <td className="p-1">{i.to ?? '—'}</td>
                  <td className="p-1">{i.laws?.length ? i.laws.join(', ') : '—'}</td>
                  <td className="p-1">{i.status}<span className="block text-xs text-muted-foreground">{`v${i.version} by ${shortActor(i.by)} · ${day(i.at)}`}</span></td>
                  <td className="p-1">{cameBack(i)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  )
}
