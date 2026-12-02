import { STATUS } from '@bifrost/ui/city/world'
import { useQuery } from '@tanstack/react-query'
import { OpsSection } from '@/components/layout/OpsSection'
import { fetchBusNextgen, generationSegments, movedWithoutEvidence, problemProofText, type BusNextgen, type NextgenReader, type NextgenStep } from './busNextgen'
import { operatorTime } from '@/lib/shell/operatorClock'

const COLOR: Record<string, string> = {
  replaced: 'var(--primary)',
  merged: 'var(--success)',
  deleted: 'var(--color-lamp-red)',
  kept: 'var(--color-lamp-gray)',
  announced: 'var(--warning)',
}
const LABEL: Record<string, string> = {
  replaced: 'replaced by a new piece',
  merged: 'kept and reworked',
  deleted: 'dead, deleted',
  kept: 'kept as it is',
  'not-a-channel': 'not a channel between modules',
  announced: 'stays, says its changes on the bus',
  'not-this-way': 'not this way',
  reserved: 'reserved',
}

/** 153 → now → 64: each disposition a segment, its retired part solid, the rest faint. */
function GenerationBar({ d }: { d: BusNextgen }) {
  const p = d.progress
  const segs = generationSegments(p.counts, p.start)
  return (
    <div className="flex w-full min-w-0 flex-col gap-1.5" data-testid="bus-generation-bar">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-2xl font-semibold font-mono-tabular">{p.removed ?? p.retired}<span className="text-base text-muted-foreground"> / {p.removable ?? p.start}</span></span>
        <span className="text-sm text-muted-foreground">old channels removed · {p.to_go} to go</span>
      </div>
      <div className="relative h-5 w-full overflow-hidden rounded bg-[var(--card-fill)]" role="img"
        aria-label={`${p.now} of ${p.start} channels left`}>
        <div className="flex h-full w-full">
          {segs.flatMap(s => [
            <div key={`${s.disposition}-retired`} className="h-full shrink-0" title={`${s.disposition} retired: ${LABEL[s.disposition] ?? ''}`}
              style={{ width: `${s.retired}%`, background: COLOR[s.disposition] ?? 'var(--muted-foreground)' }} />,
            <div key={`${s.disposition}-left`} className="h-full shrink-0" title={`${s.disposition} left: ${LABEL[s.disposition] ?? ''}`}
              style={{ width: `${s.left}%`, background: COLOR[s.disposition] ?? 'var(--muted-foreground)', opacity: 0.3 }} />,
          ])}
        </div>
      </div>
      <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-xs text-muted-foreground">
        {p.counts.filter(c => c.total > 0).map(c => (
          <li key={c.disposition} className="flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-sm" style={{ background: COLOR[c.disposition] ?? 'var(--muted-foreground)' }} />
            {c.disposition} {c.retired}/{c.total}
          </li>
        ))}
      </ul>
      {p.end != null && (
        <p className="m-0 text-xs text-muted-foreground">
          At the end: {p.stays} of the {p.start} stay where they are, plus {p.new_pieces} new pieces = {p.end} (the design's {p.target} counts only what is kept, reworked or new).
        </p>
      )}
      {d.problems && <ProblemLine p={d.problems} />}
      {p.steps && <StepTable steps={p.steps} />}
    </div>
  )
}

function ProblemLine({ p }: { p: NonNullable<BusNextgen['problems']> }) {
  return (
    <div className="text-xs" data-testid="bus-problem-channels">
      <span className="font-medium">Problem channels: {p.connected} connected / {p.live}</span>
      <span className="text-muted-foreground">
        {' '}· {p.deleted} deleted · {p.pending} pending · {p.todo} to do · {problemProofText(p)}
        {p.unmeasured > 0 && ` · ${p.unmeasured} unmeasured`}
      </span>
      {p.open.length > 0 && <p className="m-0 text-muted-foreground">Open: {p.open.join(', ')}</p>}
      {p.drilled_only && p.drilled_only.length > 0 && <p className="m-0 text-muted-foreground">Proven by a drill only: {p.drilled_only.join(', ')}</p>}
      {p.unproven.length > 0 && <p className="m-0 text-muted-foreground">Connected, no proof yet: {p.unproven.join(', ')}</p>}
    </div>
  )
}

/**
 * Bus → Generation: the communication layer's change of generation, from its
 * registers (bus/effect): channels left of the old 153 toward 64, by
 * disposition; the latest retired; the source switch; the baselines, each
 * taken by the system at its time.
 */
export function BusGenerationSection() {
  const q = useQuery({ queryKey: ['bus-nextgen'], queryFn: fetchBusNextgen, refetchInterval: 60_000, retry: false })
  const d = q.data
  let body
  if (q.isError) body = <p className="m-0 text-sm text-muted-foreground">{`Could not read the generation: ${q.error instanceof Error ? q.error.message : 'request failed'}`}</p>
  else if (!d) body = <p className="m-0 text-sm text-muted-foreground">Loading…</p>
  else body = (
    <div className="flex w-full min-w-0 flex-col gap-3">
      <GenerationBar d={d} />
      <div className="grid min-w-0 gap-3 md:grid-cols-2">
        <div className="min-w-0">
          <p className="m-0 mb-1 text-xs font-medium text-muted-foreground">Latest retired</p>
          {d.progress.recent.length === 0 ? <p className="m-0 text-sm text-muted-foreground">None yet.</p> : (
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-sm">
              {d.progress.recent.map(c => (
                <li key={c.id} className="min-w-0 truncate" title={c.what}>
                  <span className="font-mono-tabular">{c.id}</span> · {c.retired?.at} · <span className="text-muted-foreground">{c.what}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="min-w-0">
          <p className="m-0 mb-1 text-xs font-medium text-muted-foreground">Source switch</p>
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-sm">
            {d.readers.map(g => (
              <li key={g.id}>
                {g.title}: <span className="font-mono-tabular">{g.counts.moved ?? 0} moved · {g.counts.retired ?? 0} retired · {g.counts.kept ?? 0} kept · {g.counts.open ?? 0} open</span>
                <ReaderEvidence readers={g.readers} />
              </li>
            ))}
          </ul>
          <p className="m-0 mb-1 mt-2 text-xs font-medium text-muted-foreground">Baselines (taken by the system at their time)</p>
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-sm">
            {d.baselines.map(b => (
              <li key={b.key} title={b.note}>
                {b.label}: {b.value != null ? <span className="font-mono-tabular">{Math.round(b.value)}</span> : <span style={{ color: STATUS.unknown.ink }}>not measured ({b.unmeasured})</span>}
                <span className="text-muted-foreground"> at {operatorTime(b.at, { seconds: true })}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <p className="m-0 text-xs text-muted-foreground">
        Read {new Date(d.generated_at).toLocaleTimeString()} from the registers in bus/effect; their tests check every retired channel is gone from the code and every moved reader's code is there.
      </p>
    </div>
  )
  return <OpsSection title="Generation" bodyPadding="compact">{body}</OpsSection>
}

/** Under a source-switch group: the moved readers with no recent run are named; the rest are counted as seen running. */
function ReaderEvidence({ readers }: { readers: NextgenReader[] }) {
  const moved = readers.filter(r => r.status === 'moved' && r.evidence)
  if (moved.length === 0) return null
  const running = moved.filter(r => r.evidence?.state === 'running')
  const missing = moved.filter(movedWithoutEvidence)
  return (
    <div className="text-xs text-muted-foreground">
      <span title={running.map(r => `${r.id}: ${operatorTime(r.evidence?.last_seen ?? '', { seconds: true })}`).join('\n')}>{running.length} seen running here</span>
      {missing.length > 0 && <span style={{ color: STATUS.warn.ink }}> · no recent run: {missing.map(r => r.id).join(', ')}</span>}
    </div>
  )
}

/** The switch step by step: cut over and proven running here are separate from the old road being gone. */
function StepTable({ steps }: { steps: NextgenStep[] }) {
  return (
    <table className="w-full text-xs" data-testid="bus-generation-steps">
      <thead className="text-muted-foreground">
        <tr><th className="text-left font-normal">Step</th><th className="text-right font-normal">Channels</th><th className="text-right font-normal">Cut over</th><th className="text-right font-normal">Seen running</th><th className="text-right font-normal">Old road gone</th></tr>
      </thead>
      <tbody className="font-mono-tabular">
        {steps.map(s => (
          <tr key={s.step}>
            <td className="font-sans">{/^\d$/.test(s.step) ? `${s.step} · ` : ''}{s.label}</td>
            <td className="text-right">{s.total}</td>
            <td className="text-right">{s.cut}</td>
            <td className="text-right" title={s.unproven?.length ? `no recent run: ${s.unproven.join(', ')}` : undefined}>
              {s.proven}{s.unproven?.length ? <span style={{ color: STATUS.warn.ink }}> ({s.unproven.length} not)</span> : null}
            </td>
            <td className="text-right">{s.retired}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
