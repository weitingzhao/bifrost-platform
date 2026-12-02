import { Fragment, useState } from 'react'
import { StatusChip, ViewState } from '@bifrost/ui'
import { instantTitle, operatorInstant } from '@/lib/shell/operatorClock'
import type { AuditRecord } from '@/api/auditTypes'
import { Panel, StateRow } from '@/components/layout/consoleLayoutV0'
import {
  POLICY_DECISION_LABEL,
  formatDecisionCommits,
  policyDecisionsHeadline,
  policyDecisionsView,
  type PolicyDecision,
} from '@/pages/shell/releases/policyDecisions'

export type ReleasePolicyDecisionsProps = {
  /** Audit records as GET /api/v1/audit returned them; undefined while unread. */
  records: AuditRecord[] | undefined
  isLoading: boolean
  error: string | null
}

const NOTE =
  'What the signed release policy decided for the latest release runs, from the audit log. A PROD request the policy refuses is answered "approval required" and leaves no audit record, so it is not listed.'

/**
 * A decision: the chip says covered or not, in the four words plus info, and the rest of the label follows as text so
 * nothing is cut. Not covered waits for a person (degraded); a run the policy started alone is a fact to notice, not a
 * success colour (info); a check it covered is ok; an unread one unknown.
 */
const DECISION_TONE = { auto_approved: 'info', covered: 'ok', not_covered: 'degraded' } as const
function DecisionChip({ decision }: { decision: PolicyDecision }) {
  if (decision.outcome === 'unknown') return <StatusChip status="unknown">{decision.status || 'unknown'}</StatusChip>
  const [head, ...rest] = POLICY_DECISION_LABEL[decision.outcome].split(' · ')
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <StatusChip status={DECISION_TONE[decision.outcome]}>{head}</StatusChip>
      {rest.length > 0 && <span className="text-xs text-muted-foreground">{rest.join(' · ')}</span>}
    </span>
  )
}

const TH = 'px-2 py-2 text-left text-xs font-normal text-muted-foreground'
const TD = 'px-2 py-2 align-top'

/**
 * The body of the page's "Release policy decisions" section: what the signed release policy last decided, read from
 * the audit log. A policy that shows as valid can still cover nothing; this is where that shows. On a phone each
 * decision is a card with the pipeline as its title.
 */
export function ReleasePolicyDecisionsSection({ records, isLoading, error }: ReleasePolicyDecisionsProps) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const toggle = (id: string) => setOpen(o => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n })
  if (error != null || records == null) {
    return (
      <Panel>
        <p className="m-0 text-xs text-muted-foreground">{NOTE}</p>
        {error != null
          // Not read is not none.
          ? <StateRow kind="failed" title={`Audit records could not be read: ${error}. What the policy decided is not known.`} />
          : isLoading ? <ViewState kind="loading" title="Reading the audit records" rows={3} cols={4} />
            : <StateRow kind="notwired" title="Audit records have not been read." />}
      </Panel>
    )
  }

  const view = policyDecisionsView(records)
  const last = view.lastAutoApproved
  return (
    <Panel>
      <p className="m-0 text-xs text-muted-foreground">{NOTE}</p>
      <div data-testid="release-policy-decisions-summary" className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs">
        <span className="text-[13px] font-semibold">{policyDecisionsHeadline(view)}</span>
        {view.decisions.length > 0 && (
          <span>{view.autoApproved === 0 ? 'none started a run without approval' : `${view.autoApproved} started a run without approval`}</span>
        )}
        <span className="text-muted-foreground">
          {last != null ? `Last run started on the policy alone: ${operatorInstant(last.at)} ${last.pipeline}` : 'No run started on the policy alone in these records'}
        </span>
        <span className="text-muted-foreground">
          {view.oldestRecordAt != null
            ? `Read from the newest ${view.recordsRead} audit records, back to ${operatorInstant(view.oldestRecordAt)}; the platform keeps no older ones.`
            : 'The audit log holds no record.'}
        </span>
      </div>
      {view.decisions.length > 0 && (
        // The short columns keep fixed widths on a desk; each decision's reasons open under its row (the row or its ›),
        // so the table stays one line a decision. On a phone each decision is a card.
        <table className="w-full text-sm sm:table-fixed" data-phone="cards">
          <thead>
            <tr><th className={`${TH} sm:w-64`}>Pipeline</th><th className={`${TH} sm:w-44`}>Time</th><th className={TH}>Decision</th><th className={`${TH} sm:w-72`}>Commits</th><th className={`${TH} sm:w-32`}><span className="sr-only">Reasons</span></th></tr>
          </thead>
          <tbody>
            {view.decisions.map(decision => {
              const reasons = decision.reasons || (decision.outcome === 'not_covered' ? 'no reason recorded' : '')
              const shown = open.has(decision.id)
              const bodyId = `release-decision-${decision.id}`
              return (
                <Fragment key={decision.id}>
                  <tr className={`border-t border-[var(--table-rule)] ${reasons ? 'cursor-pointer hover:bg-[var(--accent)]' : ''}`} onClick={reasons ? () => toggle(decision.id) : undefined}>
                    <td className={`${TD} font-mono-tabular [overflow-wrap:anywhere]`} data-label="Pipeline" title={[decision.policyId, decision.requester].filter(Boolean).join(' · ')}>{decision.pipeline}</td>
                    <td className={`${TD} whitespace-nowrap`} data-label="Time" title={instantTitle(decision.at)}>{operatorInstant(decision.at)}</td>
                    <td className={TD} data-label="Decision"><DecisionChip decision={decision} /></td>
                    <td className={`${TD} font-mono-tabular [overflow-wrap:anywhere] sm:truncate`} data-label="Commits" title={formatDecisionCommits(decision, true)}>{formatDecisionCommits(decision)}</td>
                    <td className={TD} data-label="Reasons">
                      {reasons ? <button type="button" className="v0-action" aria-expanded={shown} aria-controls={bodyId} onClick={e => { e.stopPropagation(); toggle(decision.id) }}>
                        {shown ? 'Hide reasons' : 'Reasons'} <span aria-hidden className={`inline-block transition-transform ${shown ? 'rotate-90' : ''}`}>›</span>
                      </button> : <span className="text-muted-foreground">—</span>}
                    </td>
                  </tr>
                  {shown && <tr id={bodyId} data-reasons={decision.id}>
                    <td colSpan={5} className="px-2 pb-3 text-xs [overflow-wrap:anywhere]">{reasons}</td>
                  </tr>}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      )}
    </Panel>
  )
}
