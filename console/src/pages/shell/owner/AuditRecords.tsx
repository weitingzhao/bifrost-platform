import { verdictOf, type AuditConclusion } from '@/api/auditConclusions'
import { useAuditConclusions } from './useAuditConclusions'

const day = (iso: string) => (iso ? iso.slice(0, 10) : '?')

function Row({ c }: { c: AuditConclusion }) {
  const v = verdictOf(c.verdict)
  return <li className="rounded-lg border border-[var(--card-border)] bg-[var(--card-fill)]" data-audit-conclusion={c.artifact}>
    <details>
      <summary className="flex cursor-pointer list-none flex-col gap-1 p-3">
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0"><span className="mr-2 font-mono text-xs text-muted-foreground">{c.subject.kind}</span><span className="font-semibold">{c.subject.id}</span></span>
          <span className="shrink-0 text-xs font-semibold" style={{ color: v.color }}>{v.en}</span>
        </span>
        <span className="text-xs text-muted-foreground">
          {`${day(c.at)}${c.standard ? ` · against ${c.standard}` : ''}${c.attribution?.cause ? ` · cause: ${c.attribution.cause}${c.attribution.to ? ` → ${c.attribution.to}` : ''}` : ''}`}
        </span>
      </summary>
      <div className="flex flex-col gap-1.5 border-t border-[var(--table-rule)] p-3 text-xs">
        {c.attribution?.note && <p className="m-0">{c.attribution.note}</p>}
        {c.readings.length > 0 && <ul className="m-0 list-none p-0">{c.readings.map((r, k) => <li key={k}>{`${r.name}: ${String(r.value)}${r.provenance ? ` (${r.provenance})` : ''}`}</li>)}</ul>}
        {c.not_checked.length > 0 && <p className="m-0 text-muted-foreground">Not checked: {c.not_checked.join('; ')}</p>}
        {c.evidence.length > 0 && <p className="m-0 break-all text-muted-foreground">Evidence: {c.evidence.join(' · ')}</p>}
        <p className="m-0 break-all font-mono text-muted-foreground">{c.artifact}</p>
      </div>
    </details>
  </li>
}

/** Audit → its conclusions as records: one per subject, the newest standing; opened, the readings and what was not checked. */
export function AuditRecords() {
  const { conclusions, why, loading } = useAuditConclusions()
  return <section aria-label="Audit conclusions" className="flex min-w-0 flex-col gap-2" data-audit-records>
    <h3 className="m-0 text-sm font-semibold">Conclusions</h3>
    {loading ? <p className="m-0 text-sm text-muted-foreground">Reading the audit's conclusions…</p>
      : why ? <p role="alert" className="m-0 text-sm">{`The audit's conclusions could not be read: ${why}. Unknown.`}</p>
      : !conclusions || conclusions.length === 0 ? <p className="m-0 text-sm text-muted-foreground">The audit has written no conclusion record yet.</p>
      : <ul className="m-0 grid list-none grid-cols-1 items-start gap-2 p-0 xl:grid-cols-2">{conclusions.map(c => <Row key={c.artifact} c={c} />)}</ul>}
  </section>
}
