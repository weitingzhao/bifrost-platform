import { cn } from '@bifrost/ui'
import { needsYouCountText } from '@/pages/shell/needs-you/needsYouModel'
import { ago } from '@/pages/shell/owner/ownerModel'
import type { OwnerConsoleData } from '@/pages/shell/owner/useOwnerConsole'
import { SEGMENT_TITLE, SEGMENT_WHAT, groupWaiting, loopWaitingRows, type WaitingRow, type WaitingTag } from './loopWaitingModel'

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

/** extra: rows read elsewhere (plan sign-offs); extraUnknown: why some of them could not be read. */
export function LoopWaiting({ data, extra = [], extraUnknown }: { data: OwnerConsoleData; extra?: WaitingRow[]; extraUnknown?: string }) {
  const { needsYou } = data
  const rows = [...loopWaitingRows(data), ...extra]
  const groups = groupWaiting(rows)
  const unknown = needsYou.count.state === 'unknown' ? needsYou.count.reason : null
  return <section aria-label="Waiting" className="flex min-w-0 flex-col gap-4">
    <p className="m-0 text-sm">
      <span className="font-semibold">Waiting on you · {needsYou.count.state === 'known' ? rows.length : needsYouCountText(needsYou.count)}</span>

    </p>
    {unknown && <p role="alert" className="m-0 text-sm">Not everything could be read, so this list may be short: {unknown}</p>}
    {extraUnknown && <p role="alert" className="m-0 text-sm">{extraUnknown}</p>}
    {data.alertsError && <p role="alert" className="m-0 text-sm">What needs your hands could not be read: {data.alertsError}</p>}
    {groups.map(g => <div key={g.segment} data-waiting-group={g.segment} className="flex flex-col gap-2">
      <h3 className="m-0 flex items-baseline gap-2 text-sm font-semibold">
        <span>{SEGMENT_TITLE[g.segment]}</span>
        <span className={g.rows.length > 0 ? 'rounded-full bg-[var(--primary)] px-2 text-xs text-[var(--primary-foreground)]' : 'text-xs text-muted-foreground'}>{g.rows.length}</span>
      </h3>
      <p className="m-0 text-xs text-muted-foreground">{SEGMENT_WHAT[g.segment]}</p>
      {g.rows.length > 0 && <ul className="m-0 flex list-none flex-col gap-2 p-0">{g.rows.map(r => <Row key={r.id} row={r} now={needsYou.now} />)}</ul>}
    </div>)}
    <a href="#records?tab=closed" className="text-sm">What you decided recently → Decided</a>
  </section>
}
