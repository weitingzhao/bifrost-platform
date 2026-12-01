import { needsYouCountText, type WaitTone } from '@/pages/shell/needs-you/needsYouModel'
import { ago } from '@/pages/shell/owner/ownerModel'
import type { OwnerConsoleData } from '@/pages/shell/owner/useOwnerConsole'
import {
  COUNT_COLOR, SEGMENT_TITLE, SEGMENT_WHAT, decidedRows, groupTone, groupWaiting, loopWaitingRows,
  type DecidedRow, type WaitingRow, type WaitingSegment, type WaitingTag,
} from './loopWaitingModel'

/*
 * Loop · Overview's queue (design log 2026-12-01): first a summary of how much waits on the Owner and where; then one
 * card per segment of the loop, always there, each with what waits now (or an empty slot that keeps its place) and
 * what he decided recently there, with the way to the whole history.
 */

/** Tags only describe: plain text, never shaped like something to press. The owner's classes stand out by colour. */
const TAG_TONE: Record<WaitingTag['tone'], string> = {
  owner: 'font-semibold text-[var(--color-warning)]',
  level: 'text-muted-foreground',
  env: 'font-semibold text-foreground',
  how: 'text-muted-foreground',
  muted: 'italic text-muted-foreground',
}

/** The one thing to press: a filled button with its verb. */
const BUTTON = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-1 rounded-[var(--control-radius)] bg-[var(--primary)] px-4 text-sm font-semibold text-[var(--primary-foreground)] no-underline shadow-sm hover:opacity-90'

function CountPill({ n, tone }: { n: number; tone: WaitTone }) {
  if (n === 0) return <span className="text-xs text-muted-foreground">0</span>
  return <span className="inline-flex min-w-6 items-center justify-center rounded-full px-2 text-xs font-bold text-black" style={{ backgroundColor: COUNT_COLOR[tone] }}>{n}</span>
}

function Row({ row, now }: { row: WaitingRow; now: number }) {
  return <li className="flex flex-col gap-2 rounded-lg border border-[var(--card-border)] bg-[var(--card-fill)] p-3 sm:flex-row sm:items-center">
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="font-semibold">{row.title}</span>
      <span className="text-xs">
        {row.tags.map((t, i) => <span key={t.text} title={t.title} className={TAG_TONE[t.tone]}>{i > 0 && <span className="text-muted-foreground"> · </span>}{t.text}</span>)}
        {row.since && <span className="text-muted-foreground">{row.tags.length > 0 ? ' · ' : ''}waiting {ago(row.since, now)}</span>}
      </span>
      {row.note && <span className="truncate text-xs text-muted-foreground">{row.note}</span>}
    </div>
    <a href={row.href} className={BUTTON}>{row.action} →</a>
  </li>
}

const DECIDED_SHOWN = 3

/** The handled line in a word or two: what he decided and, when it ran, how that went. */
function outcomeOf(line: string): string {
  if (!line) return ''
  if (/failed/i.test(line)) return 'Approved · failed'
  if (/^rejected/i.test(line)) return 'Rejected'
  if (/^you approved/i.test(line)) return 'Approved'
  return line.split(' at ')[0]
}

function Decided({ rows, now }: { rows: DecidedRow[]; now: number }) {
  return <div className="flex flex-col gap-1 border-t border-[var(--table-rule)] pt-2">
    <p className="m-0 flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
      <span>Decided recently · {rows.length}</span>
      <a href="#records?tab=closed" className="text-xs font-semibold text-[var(--primary)] underline underline-offset-2">All decided →</a>
    </p>
    {rows.length === 0
      ? <p className="m-0 text-xs text-muted-foreground">Nothing in the last days.</p>
      : <ul className="m-0 flex list-none flex-col gap-0.5 p-0">{rows.slice(0, DECIDED_SHOWN).map(r => <li key={r.id}>
          <a href={r.href} className="flex min-h-10 flex-col justify-center gap-0.5 rounded px-1 text-xs text-foreground no-underline hover:bg-secondary">
            <span className="truncate font-semibold">{r.title}</span>
            <span className="text-muted-foreground">{outcomeOf(r.line)}{outcomeOf(r.line) ? ' · ' : ''}{ago(new Date(r.at).toISOString(), now)}</span>
          </a>
        </li>)}</ul>}
  </div>
}

/** extra: rows read elsewhere (plan sign-offs); extraUnknown: why some of them could not be read. */
export function LoopWaiting({ data, extra = [], extraUnknown }: { data: OwnerConsoleData; extra?: WaitingRow[]; extraUnknown?: string }) {
  const { needsYou } = data
  const now = needsYou.now
  const rows = [...loopWaitingRows(data), ...extra]
  const groups = groupWaiting(rows)
  const decided = decidedRows(needsYou.recent)
  const decidedOf = (segment: WaitingSegment) => decided.filter(d => d.segment === segment)
  const unknown = needsYou.count.state === 'unknown' ? needsYou.count.reason : null
  const known = needsYou.count.state === 'known'
  return <section aria-label="Waiting on you" className="flex min-w-0 flex-col gap-3">
    <div data-waiting-summary className="flex flex-col gap-2 rounded-xl border border-[var(--card-border)] bg-[var(--card-fill)] p-3">
      <p className="m-0 flex items-baseline gap-2">
        <span className="text-2xl font-bold" style={rows.length > 0 ? { color: COUNT_COLOR[groupTone(rows, now)] } : undefined}>{known ? rows.length : needsYouCountText(needsYou.count)}</span>
        <span className="text-sm font-semibold">{rows.length === 1 ? 'thing waits on you' : 'things wait on you'}</span>
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {groups.map(g => <button key={g.segment} type="button" onClick={() => document.getElementById(`waiting-${g.segment}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })}
          className="inline-flex min-h-11 items-center justify-between gap-2 rounded-[var(--control-radius)] border border-[var(--card-border)] bg-[var(--control-fill)] px-3 text-sm font-semibold text-foreground hover:border-[var(--primary)]">
          {SEGMENT_TITLE[g.segment]} <CountPill n={g.rows.length} tone={groupTone(g.rows, now)} /><span aria-hidden className="text-muted-foreground">↓</span></button>)}
      </div>
    </div>
    {unknown && <p role="alert" className="m-0 text-sm">Not everything could be read, so these lists may be short: {unknown}</p>}
    {extraUnknown && <p role="alert" className="m-0 text-sm">{extraUnknown}</p>}
    {data.alertsError && <p role="alert" className="m-0 text-sm">What needs your hands could not be read: {data.alertsError}</p>}
    {groups.map(g => <div key={g.segment} id={`waiting-${g.segment}`} data-waiting-group={g.segment}
      className="flex scroll-mt-28 flex-col gap-2 rounded-xl border border-[var(--card-border)] p-3"
      style={g.rows.length > 0 ? { borderColor: COUNT_COLOR[groupTone(g.rows, now)] } : undefined}>
      <h3 className="m-0 flex items-center gap-2 text-base font-semibold">
        <span>{SEGMENT_TITLE[g.segment]}</span>
        <CountPill n={g.rows.length} tone={groupTone(g.rows, now)} />
      </h3>
      <p className="m-0 text-xs text-muted-foreground">{SEGMENT_WHAT[g.segment]}</p>
      {g.rows.length > 0
        ? <ul className="m-0 flex list-none flex-col gap-2 p-0">{g.rows.map(r => <Row key={r.id} row={r} now={now} />)}</ul>
        : <p className="m-0 flex min-h-12 items-center justify-center rounded-lg border border-dashed border-[var(--card-border)] text-sm text-muted-foreground">{known ? 'Nothing waits here now' : 'Not read yet'}</p>}
      {g.segment !== 'hands' && <Decided rows={decidedOf(g.segment)} now={now} />}
    </div>)}
  </section>
}
