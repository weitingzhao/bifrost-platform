import { DOMAINS, domainOfSeat } from '../scopeDomains'
import { DAY, type Debt, read, splitWidget, unread } from './widget'

const debtDomain = (map: string | undefined, line: string | undefined) => DOMAINS.find(k => map != null && k.map?.includes(map))?.id ?? (line ? domainOfSeat(line) : null)
const STATE: Record<string, NonNullable<Debt['state']>> = { 未开始: 'todo', 在做: 'doing', 待你签收: 'sign' }
/** Every tech debt on the books, in the domain that owes it. */
export default splitWidget<Debt>({ block: 'owed-list', rows: d => {
  const not = unread(d.debt)
  if (not !== null) return not
  const x = read(d.debt)
  if (x && !x.measured) return x.why ?? 'not measured'
  const entries = x?.entries ?? []
  // The counts alone, with no entry beside them, are not an empty list.
  if (x?.count && !entries.length) return 'the debts were counted and not listed'
  return entries.map(e => { const at = Date.parse(e.first_seen?.at ?? ''); const line = (e as { line?: string }).line; return { id: e.id, domain: debtDomain(e.domain, line), ...(line ? { line } : {}), days: Number.isNaN(at) ? null : Math.floor((d.now - at) / DAY), urgent: e.priority === 'P1', title: e.title, ...(STATE[e.state ?? ''] ? { state: STATE[e.state!]! } : {}) } })
}, of: own => {
  const old = own.filter(r => (r.days ?? 0) > 30).length, urgent = own.filter(r => r.urgent).length
  return { kind: 'debt', name: 'Tech debt', value: String(own.length), unit: own.length === 1 ? 'debt open' : 'debts open', say: `${old ? `${old} older than a month` : 'None older than a month'}${urgent ? `, ${urgent} of the most urgent kind` : ''}.`, debts: own, draw: { as: 'age', debts: own } }
} })
