import { domainOfSeat } from '../scopeDomains'
import { type Verdict, nameOf, pct, read, splitWidget, unread } from './widget'

const VERDICT: Record<string, Verdict['verdict']> = { 达到: 'met', 部分: 'partly', 没达到: 'missed' }
/** "LAW-6/s1" read aloud; a ledger id by its title when one was read. */
const subject = (id: string, titles: ReadonlyMap<string, string>) => { const law = /^LAW-(\d+)\/s?-?(.+)$/.exec(id); return law ? `Law ${law[1]}, standard ${law[2]}` : titles.get(id) ?? id.replace(/^([^/]+)\//, (_, l: string) => `${nameOf(domainOfSeat(l)) || l} `) }

/** What the audit judged this week, in the domain it judged. */
export default splitWidget<Verdict>({ block: 'audit-verdicts', rows: d => {
  const not = unread(d.verdicts)
  if (not !== null) return not
  const rows = (read(d.verdicts)?.readings ?? []).filter(r => r.name === 'audit_conclusions'), none = rows.find(r => r.value == null)
  // A reading with no value was not worked out; nothing judged is no row at all.
  if (none) return none.note ?? 'the verdicts were not worked out'
  return rows.flatMap(r => {
    const said = (r.note ?? '').split(',').map(x => x.trim()).filter(Boolean)
    return Array.from<unknown, Verdict>({ length: Math.round(r.value ?? 0) }, (_, i) => { const id = said[i] ?? `${r.labels?.line ?? ''} ${i + 1}`; return { id, text: subject(id, d.titles), domain: domainOfSeat(r.labels?.line ?? ''), ...(r.labels?.line ? { line: r.labels.line } : {}), verdict: VERDICT[r.labels?.verdict ?? ''] ?? 'unread' } })
  }).filter(v => v.verdict !== 'unread')
}, of: own => {
  const n = (k: Verdict['verdict']) => own.filter(v => v.verdict === k).length, met = n('met'), partly = n('partly'), missed = n('missed')
  return { kind: 'history', name: 'Report card', value: pct(met, own.length), unit: `${met} of ${own.length} this week came true`, say: missed ? `${missed} did not work out${partly ? `, ${partly} only partly` : ''}.` : partly ? `${partly} only partly worked.` : 'All of it worked.', ...(met < own.length ? { tone: met / own.length >= 0.8 ? 'warn' as const : 'bad' as const } : {}), verdicts: own, draw: { as: 'verdicts', verdicts: own } }
} })
