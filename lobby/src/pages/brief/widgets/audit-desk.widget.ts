import type { Acceptance } from '../auditBlocks'
import { cardWidget } from './card'
import { type Stop, ago, nameOf, read, widget } from './widget'
import { domainOfSeat } from '../scopeDomains'

/** What waits on the audit: the tasks sent to it, and the checks whose date has passed. What has stopped is the checks
 *  past their date by the ledger, and the tasks that do not move by the task letters. */
export default widget({ block: 'audit-desk', make: (d, card) => {
  if (!card) return undefined
  const lines = read(d.lines)
  // Without the ledger it is not known which checks are past their date, so what stopped is not either (LAW-8).
  if (!lines) return d.lines && !d.lines.ok ? d.lines.reason : undefined
  const past = lines.lines.flatMap(l => {
    const a = (l as { acceptance?: Partial<Acceptance> & { delivered_at?: Record<string, string> } }).acceptance
    return (a?.verify_overdue_ids ?? []).map((id): Stop => {
      const at = Date.parse(a?.delivered_at?.[id] ?? ''), seconds = Number.isNaN(at) ? 0 : (d.now - at) / 1000
      return { text: id, seconds, who: 'Audit', say: `the check of ${id} is past its date${seconds ? `, ${ago(seconds)} after it was delivered` : ''}`, note: nameOf(domainOfSeat(l.id)) || l.id }
    })
  })
  const had = card.counted && 'stops' in card.counted ? card.counted.stops : []
  return cardWidget({ ...card, counted: { stops: [...past, ...had], called: 'past due' } }, 'now', 'audit')
} })
