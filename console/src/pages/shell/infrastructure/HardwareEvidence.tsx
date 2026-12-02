import { useState } from 'react'
import { CardView } from '@bifrost/ui/city/CardView'
import { LedgerGrid } from '@bifrost/ui/city/ledger'
import { objectsIn, pathKey, readingView, readQuality, type ObservationSnapshot } from '@bifrost/ui/city/observation'
import { useHardwareObservation } from '@/domains/foundation/observation-access'
import { useNowMs } from '@/hooks/useNowMs'
import { SectionBand } from '@bifrost/ui'
import { Panel, StateRow } from '@/components/layout/consoleLayoutV0'
import { engineNotReachedText, useEngineLive } from '@/api/engineLive'

/** Console presentation only: all identity, measurements and quality come from the shared snapshot. */
export function HardwareSnapshot({ snapshot, at }: { snapshot: ObservationSnapshot; at: string }) {
  const [selected, select] = useState('')
  const object = selected ? objectsIn(snapshot.content.tree).find(row => pathKey(row.path) === selected) : undefined
  const reads = snapshot.evidence[selected] ?? []
  const panels = readingView.present(snapshot, { selected: object?.path ?? [], metrics: true, at })
  return <div className="overflow-x-auto [&_table]:w-full [&_th]:text-left [&_td]:p-2 [&_th]:p-2 [&_tr]:border-b [&_button]:underline">
    <p className="text-xs text-muted-foreground">Source mode: {snapshot.provenance === 'fixture' ? 'Simulated fixture' : snapshot.provenance === 'recorded' ? 'Recorded response — not live' : snapshot.provenance} · Snapshot {snapshot.id} · Captured {snapshot.capturedAt}</p>
    {panels.map(panel => <div key={panel.id}>{panel.blocks.map((block, index) => block.kind === 'table'
      ? <LedgerGrid key={index} table={block} selected={selected} onSelect={select} scope="Prod topology hardware · current supplied snapshot" />
      : <CardView key={index} body={[block]} open={select} />)}</div>)}
    <details open={selected !== ''}>
      <summary>Object evidence {selected || '(select an object)'}</summary>
      {selected !== '' && !object && <p>Object is not represented in this snapshot. Selection retained.</p>}
      {object && <CardView body={[{ kind: 'facts', rows: [
        { label: 'Object path', value: selected || '(root)' },
        { label: 'Reported state', value: object.place.state ?? 'unknown' },
        { label: 'Read quality', value: readQuality(reads, at) },
        { label: 'Context time', value: at },
        ...(object.place.meter ? [{ label: 'Raw value / capacity', value: `${object.place.meter.used ?? 'unknown'} / ${object.place.meter.of ?? 'unknown'} ${object.place.meter.unit}` }] : []),
      ] }]} />}
      {reads.length === 0 && <p>Source or measurement time is not supplied. Unknown.</p>}
      {reads.map((read, i) => <CardView key={read.source + i} body={[{ kind: 'facts', rows: [
        { label: 'Source', value: read.source }, { label: 'Outcome', value: read.outcome },
        { label: 'Evaluation time', value: read.evaluatedAt ?? 'Unknown (not scrape time)' },
        { label: 'Received at', value: read.receivedAt }, { label: 'Refresh deadline', value: read.expiresAt ?? 'Not supplied' },
        { label: 'Detail', value: read.detail ?? 'Not supplied' },
      ] }]} />)}
    </details>
  </div>
}

function HardwareRead() {
  const query = useHardwareObservation()
  const engineLive = useEngineLive()
  const at = new Date(useNowMs()).toISOString()
  // A down engine is said as such, and what it answered before is not shown as if it were current.
  if (engineLive.state === 'down') return <StateRow kind="failed" title="Hardware not read" detail={engineNotReachedText(engineLive.downReason ?? 'no reason given')} />
  return <>
    {query.isPending && <p>Loading hardware evidence…</p>}
    {query.isError && <StateRow kind="failed" title="Hardware refresh failed" detail={`${query.error instanceof Error ? query.error.message : String(query.error)}.${query.data ? ' The data below is from its displayed capture time.' : ''}`} />}
    {query.data && <HardwareSnapshot snapshot={query.data} at={at} />}
  </>
}

/** Opt in so entering Console does not acquire every observation source. No workflow actions. */
export function HardwareEvidence() {
  const [open, setOpen] = useState(false)
  // The band folds it and nothing is read until it opens; the band's own button says what a click does.
  return <>
    <SectionBand id="hosts-hardware-evidence" title="Hardware evidence" persistKey="console#hosts" open={open} onOpenChange={setOpen} className="mt-1 min-h-10 lg:mt-3"
      note="Shared hardware readings from prod topology and monitoring"
      actions={<button type="button" className="v0-action" aria-expanded={open} aria-label={open ? 'Hide hardware evidence' : 'Show hardware evidence'} onClick={() => setOpen(value => !value)}>{open ? 'Hide' : 'Show'}</button>} />
    <Panel>
      <p className="m-0 text-xs text-muted-foreground">Shared hardware readings from prod topology and monitoring. This scope is independent of the viewer environment shown in Runtime map.</p>
      {open && <HardwareRead />}
    </Panel>
  </>
}
