import { domainOfSeat } from '../scopeDomains'
import { type Round, ago, dayOf, nameOf, pct, plural, read, splitWidget, unread } from './widget'

/** Each line's open round, in its domain: how many of its items are delivered, and whether it is past its date. */
export default splitWidget<Round>({
  block: 'lines-plan',
  rows: d => {
    const not = unread(d.lines)
    if (not !== null) return not
    const open = (read(d.lines)?.lines ?? []).filter(l => l.current_round?.items_total).map(l => ({ l, domain: domainOfSeat(l.id) }))
    return open.map(({ l, domain }, i): Round => {
      const r = l.current_round as { id?: string; items_delivered?: number; items_total?: number; left_ids?: string[] }
      const at = d.rounds.get(l.id), delivered = r.items_delivered ?? 0, due = at?.due ?? null
      // Two lines of one domain, each with a round: the second says whose it is.
      const second = domain == null || open.findIndex(x => x.domain === domain) !== i
      const own = l.id.replace(/^[\d-]+/, '').replace(/^sdk-|-(brief|ui)$/g, '').replace(/-/g, ' ').replace(/^(\w{1,3}$|\w)/, x => x.toUpperCase())
      return { line: l.id, name: `Round ${/R(\d+)$/.exec(r.id ?? '')?.[1] ?? ''}`.trim(), label: second ? own : nameOf(domain), domain, delivered, total: r.items_total!, started: at?.started ?? null, due, dated: at != null, lateMs: due != null && delivered < r.items_total! && due < d.now ? d.now - due : 0, left: (r.left_ids ?? []).map(id => ({ id, title: d.titles.get(id) ?? id })) }
    })
  },
  of: (rounds, d) => {
    const done = rounds.reduce((n, r) => n + r.delivered, 0), all = rounds.reduce((n, r) => n + r.total, 0)
    const late = [...rounds].sort((a, b) => b.lateMs - a.lateMs)[0]!, full = rounds.filter(r => r.delivered >= r.total).length, undated = rounds.filter(r => r.dated && r.due == null && r.delivered < r.total).length
    const next = rounds.map(r => r.due).filter((x): x is number => x != null && x > d.now).sort((a, b) => a - b)[0]
    return {
      kind: 'build', name: rounds.length === 1 ? rounds[0]!.name : 'Rounds under way', value: pct(done, all), unit: `${done} of ${all} delivered`, ...(late.lateMs ? { late: true } : {}),
      say: late.lateMs ? `${late.label} is ${ago(late.lateMs / 1000)} past its date.` : full === rounds.length ? 'All delivered, it only needs closing.' : undated ? `${plural(undated, 'round')} ${undated === 1 ? 'has' : 'have'} no finish date.` : next ? `The next is due ${dayOf(next)}.` : `${all - done} left.`,
      rounds, draw: { as: 'round', now: d.now, rounds },
    }
  },
})
