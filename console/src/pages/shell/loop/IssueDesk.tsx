import type { OwnerIssue } from '@/api/ownerIssues'
import { shortActor } from '@/lib/delivery/releaseWindowWords'
import { formatShellHash } from '@/lib/shell/consoleRoutes'
import { useHashParam } from '@/lib/shell/useHashSection'
import { ISSUE_ACTIONS, useOwnerIssues } from '@/pages/shell/owner/OwnerIssues'
import { TABS, TAB_TITLE, TAB_WHAT, issuesIn, openReason, tabCounts, tabOf, type IssueTab } from './issueDeskModel'

/*
 * Laws · Issues as a desk of tickets: Open first, then Watching, Solved and Dropped, each its own list with its count,
 * so the open ones never drown in the rest. The stage is the platform's; the page only sorts.
 */

const tabHref = (tab: IssueTab) => formatShellHash('command', new URLSearchParams({ section: 'issues', stage: tab }).toString())

const OPEN_WORD = {
  'came-back': (i: OwnerIssue) => ({ text: `Came back ×${i.said_after_law ?? 0} after its law`, color: 'var(--color-danger)' }),
  'no-law': () => ({ text: 'No law yet', color: 'var(--color-warning)' }),
  'not-carried-out': () => ({ text: 'Law not carried out', color: 'var(--color-warning)' }),
}
const TAB_WORD: Record<Exclude<IssueTab, 'open'>, { text: string; color: string }> = {
  watching: { text: 'Too early to say', color: 'var(--muted-foreground)' },
  solved: { text: 'Not said again', color: 'var(--color-lamp-green, var(--primary))' },
  dropped: { text: 'Dropped', color: 'var(--muted-foreground)' },
}
const wordOf = (i: OwnerIssue) => {
  const tab = tabOf(i)
  if (tab === null) return { text: 'Stage unknown', color: 'var(--muted-foreground)' }
  return tab === 'open' ? OPEN_WORD[openReason(i)](i) : TAB_WORD[tab]
}

const day = (iso: string) => (iso ? iso.slice(0, 10) : '')

function Ticket({ i }: { i: OwnerIssue }) {
  const word = wordOf(i)
  const goes = ISSUE_ACTIONS.find(([k]) => k === i.action)?.[1] ?? i.action
  return <li className="rounded-lg border border-[var(--card-border)] bg-[var(--card-fill)]">
    <details>
      <summary className="flex cursor-pointer list-none flex-col gap-1.5 p-3">
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0"><span className="mr-2 font-mono text-xs font-semibold text-[var(--primary)]">{i.issue}</span><span className="font-semibold">{i.title}</span></span>
          <span className="shrink-0 text-xs font-semibold" style={{ color: word.color }}>{word.text}</span>
        </span>
        <span className="text-xs text-muted-foreground">
          {`Said ${i.times} times · last ${day(i.last_at)}${i.stage_since ? ` · here since ${day(i.stage_since)}` : ''} · goes to: ${goes}${i.to ? ` · ${i.to} acts` : ''}`}
          {i.laws && i.laws.length > 0 && <> · answered by <span className="font-semibold text-foreground">{i.laws.join(', ')}</span></>}
        </span>
      </summary>
      <div className="flex flex-col gap-2 border-t border-[var(--table-rule)] p-3 text-sm">
        {(i.quotes ?? []).length > 0 && <div className="flex flex-col gap-1">{(i.quotes ?? []).map((qt, k) => <q key={k} className="block text-muted-foreground">{qt}</q>)}</div>}
        {i.detail && <p className="m-0">{i.detail}</p>}
        {i.gap && <p className="m-0 text-muted-foreground">Gap: {i.gap}</p>}
        <p className="m-0 text-xs text-muted-foreground">{`First said ${day(i.first_at)} · ${i.evidence.length} messages · ${i.kinds.join(', ')} · v${i.version} by ${shortActor(i.by)}${i.at ? ` on ${day(i.at)}` : ''}`}</p>
      </div>
    </details>
  </li>
}

export function IssueDesk() {
  const { q, loading } = useOwnerIssues()
  const asked = useHashParam('stage')
  const tab: IssueTab = (TABS as string[]).includes(asked ?? '') ? asked as IssueTab : 'open'
  if (loading) return <p className="m-0 text-sm text-muted-foreground">Reading the issues…</p>
  if (q.isError || !q.data) return <p role="alert" className="m-0 text-sm">The issues could not be read{q.error instanceof Error ? `: ${q.error.message}` : ''}. Unknown.</p>
  const all = q.data.issues
  const counts = tabCounts(all)
  const list = issuesIn(tab, all)
  return <section aria-label="Issues" className="flex min-w-0 flex-col gap-3" data-issue-desk>
    <div role="tablist" aria-label="Issue stages" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {TABS.map(t => <a key={t} role="tab" href={tabHref(t)} aria-selected={t === tab}
        className="flex min-h-14 flex-col justify-center rounded-lg border border-[var(--card-border)] px-3 py-2 text-foreground no-underline hover:border-[var(--primary)] aria-selected:border-2 aria-selected:border-[var(--primary)] aria-selected:bg-[color-mix(in_srgb,var(--primary)_14%,transparent)]">
        <span className="text-xl font-semibold tabular-nums" style={t === 'open' && counts.open > 0 ? { color: 'var(--color-warning)' } : undefined}>{counts[t]}</span>
        <span className="text-xs text-muted-foreground">{TAB_TITLE[t]}</span>
      </a>)}
    </div>
    <p className="m-0 text-xs text-muted-foreground">{TAB_WHAT[tab]}{counts.unknown > 0 ? ` · ${counts.unknown} with no stage from the platform: unknown.` : ''}</p>
    {list.length === 0
      ? <p className="m-0 flex min-h-12 items-center justify-center rounded-lg border border-dashed border-[var(--card-border)] text-sm text-muted-foreground">None here</p>
      : <ul className="m-0 grid list-none grid-cols-1 items-start gap-2 p-0 xl:grid-cols-2">{list.map(i => <Ticket key={i.issue} i={i} />)}</ul>}
  </section>
}
