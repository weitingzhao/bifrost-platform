import { Sparkles } from 'lucide-react'
import { type SummaryProposal, isDrawable } from './summaryProposal'

/** The bar over a summary drawn as an agent proposed (BRIEF-SPEC 5l): the subject it was arranged for, why, each
 *  widget's reason on request, and the two ways out. Keep saves it as the user's own (undoable); Dismiss leaves the
 *  page as it was. A proposal not read or not for this summary says why, with Dismiss alone. */
export function ProposalBar({ proposal, name, onKeep, onDismiss }: {
  proposal: SummaryProposal | { why: string } | null
  name: (id: string) => string
  onKeep: () => void
  onDismiss: () => void
}) {
  const ok = isDrawable(proposal)
  const reasons = ok ? Object.entries(proposal.reasons) : []
  return (
    <section className="proposal-bar" aria-label="Proposed arrangement" data-state={proposal == null ? 'reading' : ok ? 'ready' : 'failed'}>
      <Sparkles className="proposal-icon" aria-hidden="true" />
      <div className="proposal-text">
        {proposal == null ? <p className="proposal-head">Reading the proposed arrangement…</p>
          : !ok ? <p className="proposal-head">Proposed arrangement not drawn: {proposal.why}</p>
          : <>
              <p className="proposal-head">Proposed arrangement{proposal.theme ? <> for <b>{proposal.theme}</b></> : null}</p>
              {proposal.why ? <p className="proposal-why">{proposal.why}</p> : null}
              {proposal.dropped.length ? <p className="proposal-why">Left out, not drawn here: {proposal.dropped.join(', ')}</p> : null}
              {reasons.length ? (
                <details className="proposal-reasons">
                  <summary>Why each widget</summary>
                  <ul>{reasons.map(([id, r]) => <li key={id}><b>{name(id)}</b> {r}</li>)}</ul>
                </details>
              ) : null}
            </>}
      </div>
      <div className="proposal-actions">
        {ok ? <button type="button" className="proposal-keep" onClick={onKeep}>Keep it</button> : null}
        <button type="button" className="proposal-off" onClick={onDismiss}>{ok ? 'Dismiss' : 'Close'}</button>
      </div>
    </section>
  )
}
