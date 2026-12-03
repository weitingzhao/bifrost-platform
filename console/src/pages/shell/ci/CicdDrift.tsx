import { useQuery } from '@tanstack/react-query'
import { StatusChip } from '@bifrost/ui'
import { fetchCicdDrift } from '@/api/cicdDrift'
import { operatorInstant } from '@/lib/shell/operatorClock'
import { ReadFailed } from './ciReadState'

const useCicdDrift = (enabled = true) => useQuery({ queryKey: ['ci', 'cicd-drift'], queryFn: ({ signal }) => fetchCicdDrift(signal), refetchInterval: 300_000, enabled })

const SHOWN = 8

/**
 * Whether the cicd namespace runs what infra main defines, and whether the apply pipeline judges tiers with the same
 * actuation policy the platform does (TD-616: the two copies differed and every apply was refused). Not read is not none.
 */
export function CicdDrift() {
  const read = useCicdDrift()
  if (read.isPending) return null
  if (read.data == null) return <ReadFailed title="Couldn't read cicd drift" sentence="Whether the cluster runs infra main's pipelines could not be read" error={read.error} onRetry={() => void read.refetch()} />
  const r = read.data.record
  if (!read.data.recorded || r == null) return <p className="m-0 text-xs text-[var(--muted-foreground)]" data-testid="ci-cicd-drift-none">{`cicd drift: no pass recorded yet (one runs every ${read.data.every})`}</p>
  const policyOff = !r.policy_same
  const off = r.differ_count + r.not_live_count + (policyOff ? 1 : 0)
  const facts = `${operatorInstant(read.data.at)} · infra ${r.infra_commit.slice(0, 8)} · ${r.compared} objects compared`
  if (off === 0) return <p className="m-0 flex flex-wrap items-center gap-2 text-xs text-[var(--muted-foreground)]" data-testid="ci-cicd-drift-same"><StatusChip status="ok">in step</StatusChip>{`cicd runs what infra main defines; the apply pipeline's tier table matches the platform's · ${facts}`}</p>
  const rows = [
    ...(policyOff ? [{ key: 'policy', text: r.policy.read ? 'ConfigMap bifrost-actuation-policy differs from the platform\'s actuation policy: apply tiers can disagree' : `actuation policy not read${r.policy.error ? `: ${r.policy.error}` : ''}` }] : []),
    ...r.differ.map(d => ({ key: `d-${d.kind}-${d.name}`, text: `${d.kind} ${d.name} differs from ${d.file ?? 'its file'}: ${d.paths.join(', ')}` })),
    ...r.not_live.map(o => ({ key: `n-${o.kind}-${o.name}`, text: `${o.kind} ${o.name} is in ${o.file ?? 'a file'} but not in the cluster` })),
  ]
  return (
    <section aria-label="cicd drift" className="min-w-0 rounded-[var(--card-radius)] border border-l-4 border-[var(--card-border)] border-l-[var(--color-lamp-yellow)] bg-[var(--card-fill)] p-3" data-testid="ci-cicd-drift">
      <h3 className="m-0 mb-1 flex flex-wrap items-center gap-2 text-[13px] font-semibold"><StatusChip status="degraded" /><span>{`cicd differs from infra main: ${off}`}</span></h3>
      <p className="m-0 mb-1 text-xs text-[var(--muted-foreground)]">{facts}</p>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs">
        {rows.slice(0, SHOWN).map(row => <li key={row.key} className="min-w-0 [overflow-wrap:anywhere]">{row.text}</li>)}
      </ul>
      {rows.length > SHOWN && <p className="m-0 mt-1 text-xs text-[var(--muted-foreground)]">{`and ${rows.length - SHOWN} more (GET /api/v1/delivery/cicd-drift)`}</p>}
    </section>
  )
}
