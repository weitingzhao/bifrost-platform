import { domainOfSeat } from '../scopeDomains'
import { type OnProd, plural, read, splitWidget, unread } from './widget'

/** What reached PROD in each domain, and how much of it anyone has checked. */
export default splitWidget<OnProd & { domain: string | null }>({
  block: 'audit-unasked',
  rows: d => unread(d.lines) !== null ? unread(d.lines) as undefined | string : (read(d.lines)?.lines ?? []).flatMap(l => {
    const a = (l.acceptance ?? {}) as Record<string, number>, sum = (...ks: string[]) => ks.reduce((n, k) => n + (a[k] ?? 0), 0)
    const p = { domain: domainOfSeat(l.id), met: sum('accepted'), partly: sum('partly_unfixed'), booked: sum('shipped_verifying', 'verify_overdue'), unchecked: sum('shipped_unrequested') }
    return p.met + p.partly + p.booked + p.unchecked ? [p] : []
  }),
  of: own => {
    const all = (k: keyof OnProd) => own.reduce((n, l) => n + l[k], 0), p: OnProd = { met: all('met'), partly: all('partly'), booked: all('booked'), unchecked: all('unchecked') }
    return { kind: 'history', count: null, name: 'Everything on PROD', value: String(p.unchecked), unit: 'never checked', say: p.unchecked ? `${plural(p.unchecked, 'thing')} reached PROD and nobody ever checked ${p.unchecked === 1 ? 'it' : 'them'}.` : 'Everything has been checked or is booked.', draw: { as: 'checks', prod: p } }
  },
})
