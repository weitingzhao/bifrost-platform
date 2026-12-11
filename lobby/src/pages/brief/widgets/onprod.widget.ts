import { domainOfSeat } from '../scopeDomains'
import { type Checked, plural, read, splitWidget, unread } from './widget'

/** How much reached PROD and nobody checked; with items unread the number is the least it can be. */
const neverChecked = (p: Checked) => p.unchecked
  ? `${p.unread ? 'At least ' : ''}${plural(p.unchecked, 'thing')} reached PROD and nobody ever checked ${p.unchecked === 1 ? 'it' : 'them'}${p.unread ? `; ${plural(p.unread, 'more thing')} not read yet` : ''}.`
  : p.unread ? `${plural(p.unread, 'thing')} not read yet.` : 'Everything has been checked or is booked.'
/** What reached PROD in each domain, and how much of it anyone has checked. */
export default splitWidget<Checked & { domain: string | null }>({
  block: 'audit-unasked',
  rows: d => unread(d.lines) !== null ? unread(d.lines) as undefined | string : (read(d.lines)?.lines ?? []).flatMap(l => {
    const a = (l.acceptance ?? {}) as Record<string, number>, sum = (...ks: string[]) => ks.reduce((n, k) => n + (a[k] ?? 0), 0)
    const p = { domain: domainOfSeat(l.id), met: sum('accepted'), partly: sum('partly_unfixed'), booked: sum('shipped_verifying', 'verify_overdue'), unchecked: sum('shipped_unrequested'), unread: (l.rollup?.items_unread ?? 0) + (l.rollup?.items_counts_unread ?? 0) }
    return p.met + p.partly + p.booked + p.unchecked + p.unread ? [p] : []
  }),
  of: own => {
    const all = (k: keyof Checked) => own.reduce((n, l) => n + l[k], 0), p: Checked = { met: all('met'), partly: all('partly'), booked: all('booked'), unchecked: all('unchecked'), unread: all('unread') }
    // Judged, of those that reached PROD. What was not read of it, its sentence says.
    return { kind: 'history', count: { n: p.met + p.partly, of: p.met + p.partly + p.booked + p.unchecked }, name: 'Everything on PROD', value: String(p.unchecked), unit: 'never checked', say: neverChecked(p), checked: p, draw: { as: 'checks', of: p } }
  },
})
