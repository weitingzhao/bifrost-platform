import { cn } from '@bifrost/ui'
import { NeedsYouPage } from '@/pages/shell/needs-you/NeedsYouPage'
import { needsYouCountText } from '@/pages/shell/needs-you/needsYouModel'
import { ago } from '@/pages/shell/owner/ownerModel'
import type { OwnerConsoleData } from '@/pages/shell/owner/useOwnerConsole'
import { SEGMENT_TITLE, groupWaiting, waitingRows, type WaitingRow, type WaitingTag } from './loopWaitingModel'

/*
 * Loop · Waiting: everything that waits on the Owner, in one list, by the segment of the loop it comes from, each
 * row tagged with its kind (design log 2026-12-01). The full classic list stays one fold below, for what was
 * handled recently and the per-card detail.
 */

const TAG_TONE: Record<WaitingTag['tone'], string> = {
  owner: 'border-[var(--primary)] text-[var(--primary)] font-semibold',
  level: 'border-[var(--card-border)] text-foreground',
  env: 'border-[var(--card-border)] text-foreground font-semibold',
  how: 'border-transparent bg-secondary text-foreground',
  muted: 'border-dashed border-[var(--card-border)] text-muted-foreground',
}

function Row({ row, now }: { row: WaitingRow; now: number }) {
  return <li>
    <a href={row.href} className="flex min-h-12 flex-col gap-1.5 rounded-lg border border-[var(--card-border)] px-3 py-2 text-foreground no-underline hover:bg-secondary">
      <span className="flex items-start gap-2">
        <span className="min-w-0 flex-1 font-semibold">{row.title}</span>
        {row.since && <span className="shrink-0 text-xs text-muted-foreground">{ago(row.since, now)}</span>}
      </span>
      <span className="flex flex-wrap gap-1">
        {row.tags.map(t => <span key={t.text} title={t.title} className={cn('inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] leading-tight', TAG_TONE[t.tone])}>{t.text}</span>)}
      </span>
      {row.note && <span className="truncate text-xs text-muted-foreground">{row.note}</span>}
    </a>
  </li>
}

/** Every row waiting on the Owner, from the Console's reads. */
export function loopWaitingRows(data: OwnerConsoleData): WaitingRow[] {
  const { needsYou, alerts } = data
  return waitingRows({
    decide: needsYou.decide, terminal: needsYou.terminal, check: needsYou.check,
    openQuestions: needsYou.openQuestions, runtimeItems: needsYou.runtimeItems,
    // Threads gone quiet are not the Owner's to do (the coordinator checks them): they show under For your info.
    silent: [], hands: alerts?.yours ?? [],
  })
}

export function LoopWaiting({ data }: { data: OwnerConsoleData }) {
  const { needsYou } = data
  const rows = loopWaitingRows(data)
  const groups = groupWaiting(rows)
  const unknown = needsYou.count.state === 'unknown' ? needsYou.count.reason : null
  return <section aria-label="Waiting" className="flex min-w-0 flex-col gap-4">
    <p className="m-0 text-sm">
      <span className="font-semibold">Waiting on you · {needsYou.count.state === 'known' ? rows.length : needsYouCountText(needsYou.count)}</span>
      {groups.length > 0 && <span className="text-muted-foreground"> · {groups.map(g => `${SEGMENT_TITLE[g.segment]} ${g.rows.length}`).join(' · ')}</span>}
    </p>
    {unknown && <p role="alert" className="m-0 text-sm">Not everything could be read, so this list may be short: {unknown}</p>}
    {data.alertsError && <p role="alert" className="m-0 text-sm">What needs your hands could not be read: {data.alertsError}</p>}
    {groups.length === 0 && needsYou.count.state === 'known' && <p className="m-0 text-sm">Nothing waits on you.</p>}
    {groups.map(g => <div key={g.segment} className="flex flex-col gap-2">
      <h3 className="m-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{SEGMENT_TITLE[g.segment]} · {g.rows.length}</h3>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">{g.rows.map(r => <Row key={r.id} row={r} now={needsYou.now} />)}</ul>
    </div>)}
    <details className="rounded-lg border border-[var(--card-border)] px-3 py-2">
      <summary className="min-h-11 cursor-pointer text-sm font-semibold">Full detail and recently handled</summary>
      <NeedsYouPage />
    </details>
  </section>
}
