import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, DenseTag, Input, cn } from '@bifrost/ui'
import { EVENT_ID_PATTERN, clockTime, traceTimeline, type BusTraceResponse, type TimelineRow } from '@/domains/foundation/bus/busTrace'
import { signalSource } from './signalSource'

/**
 * Flows' lookup of one event's journey by id (bus/trace through the UI engine): ledger row, stream message, then each
 * receipt; a step not found is shown as missing. The board's lamps carry each topic's newest event; this takes any id.
 */
export function JourneyLookup() {
  const [draft, setDraft] = useState('')
  const [id, setId] = useState<string | null>(null)
  const valid = EVENT_ID_PATTERN.test(draft.trim())
  const onTrace = (e: FormEvent) => { e.preventDefault(); if (valid) setId(draft.trim()) }
  return (
    <section aria-label="Event journey" className="mt-4 flex min-w-0 flex-col gap-2 rounded-md bg-card p-3">
      <h2 className="m-0 text-sm font-semibold">Event journey</h2>
      <p className="m-0 text-[var(--text-dense-caption)] text-muted-foreground">Any event id (ev-&lt;n&gt;), from a lamp above or a letter: ledger row, stream message, then each receipt.</p>
      <form onSubmit={onTrace} className="flex gap-2">
        <Input aria-label="Event id" placeholder="ev-1234" value={draft} onChange={e => setDraft(e.target.value)} className="font-mono-tabular" />
        <Button type="submit" size="sm" disabled={!valid}>Trace</Button>
      </form>
      {id != null && <Journey id={id} />}
    </section>
  )
}

function Journey({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['runtime-observation', 'journey', id], queryFn: ({ signal }) => signalSource('/api/v1/bus/trace?id=' + encodeURIComponent(id), signal) as Promise<BusTraceResponse>, retry: false })
  if (q.isLoading) return <p className="m-0 text-sm text-muted-foreground">Tracing {id}…</p>
  if (q.isError) return <p className="m-0 text-sm text-destructive">{q.error instanceof Error ? q.error.message : 'Trace failed'}</p>
  const trace = q.data
  if (trace == null) return null
  const rows = traceTimeline(trace)
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
        <dt className="text-muted-foreground">Event</dt><dd className="m-0 font-mono-tabular">{trace.id}</dd>
        <dt className="text-muted-foreground">Type</dt><dd className="m-0 font-mono-tabular">{trace.type}</dd>
        <dt className="text-muted-foreground">Subject</dt><dd className="m-0 break-all font-mono-tabular">{trace.subject}</dd>
        <dt className="text-muted-foreground">Actor</dt><dd className="m-0 font-mono-tabular">{trace.actor || '—'}</dd>
        <dt className="text-muted-foreground">Cursor</dt><dd className="m-0 font-mono-tabular">{trace.cursor}</dd>
      </dl>
      <ol className="m-0 flex list-none flex-col p-0" aria-label={`Journey of ${trace.id}`}>
        {rows.map((row, i) => <Step key={row.key} row={row} last={i === rows.length - 1} />)}
      </ol>
    </div>
  )
}

function Step({ row, last }: { row: TimelineRow; last: boolean }) {
  return (
    <li className="relative flex gap-3 pb-3">
      <span className="flex flex-col items-center" aria-hidden>
        <span className={cn('mt-1 size-2.5 shrink-0 rounded-full border',
          row.missing ? 'border-dashed border-muted-foreground bg-transparent' : 'border-[var(--color-success)] bg-[var(--color-success)]')} />
        {!last && <span className="mt-1 w-px flex-1 bg-[var(--table-rule)]" />}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="flex flex-wrap items-baseline gap-2 text-sm">
          <span className={cn('font-semibold', row.missing && 'text-muted-foreground')}>{row.label}</span>
          {row.consumer != null && <span className="font-mono-tabular">{row.consumer}</span>}
          {row.missing && <DenseTag variant="warning">missing</DenseTag>}
          {row.seq != null && <span className="text-[var(--text-dense-caption)] text-muted-foreground">seq {row.seq}</span>}
        </span>
        <span className="font-mono-tabular text-[var(--text-dense-caption)] text-muted-foreground" title={row.at ?? undefined}>
          {row.at != null ? clockTime(row.at) : '—'}
          {row.delta != null ? ` · ${row.delta}` : ''}
        </span>
        {row.note != null && <span className="text-[var(--text-dense-caption)] text-muted-foreground">{row.note}</span>}
      </span>
    </li>
  )
}
