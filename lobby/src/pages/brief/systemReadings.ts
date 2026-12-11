import { type Answer, type Goal, inAmount, NothingYet, type Reading } from 'bifrost-sdk/agents'
import type { Evaluation, Reading as Row } from './briefCells'
import { type ReadDef, evaluationRead } from './briefReadList'
import { addressOfRead } from './engineReads'
import { proposedFor } from './gives'
import { wordsFor } from './readingWords'
import { DOMAINS } from './scopeDomains'

/*
 * What the platform can be asked, as the engine takes a reading (sdk/reading.ts): every number of its readout of the
 * last seven days, by the number's own name. One that is of several things at once answers in rows; where it has a whole
 * as well, the name is the whole's and <name>.rows are the parts. A number the platform begins to keep is a reading by
 * that alone.
 */

const DAYS = 7
/** The whole readout, of the platform itself: the engine reads no number that is not named. For one reading, or a few,
 *  theirs alone. */
const whole = evaluationRead(DAYS, [], false)
export const READOUT_READ: ReadDef<Evaluation> = { label: whole.label, path: addressOfRead(whole), parse: whole.parse }
export const readoutOf = (ids: readonly string[]): ReadDef<Evaluation> => evaluationRead(DAYS, [...new Set(ids.map(nameOf))].sort(), false)
const nameOf = (id: string) => id.split('.')[0]!

const labelsOf = (r: Row) => Object.entries(r.labels ?? {})
/** Of all of them: it names nothing it is of, or says all. */
const isWhole = (r: Row) => labelsOf(r).every(([, v]) => v === 'all')
/** A time, kept as a number. */
const isTime = (r: Row) => r.unit === 'unix_seconds'
function shapeOf(rows: readonly Row[]): { whole?: Row; parts: readonly Row[] } {
  const whole = rows.find(isWhole) ?? (rows.length === 1 && !isTime(rows[0]!) ? rows[0] : undefined)
  return { ...(whole ? { whole } : {}), parts: rows.filter(r => r !== whole) }
}

const domainOf = (map: string | undefined) => DOMAINS.find(d => (d.map ?? [d.id]).includes(map ?? ''))?.id ?? null
/** Where a number is: its map domain's, which its widgets count in, with the proposal's category (gives.ts) where the
 *  proposal has it there too; and what it is worked out from. A domain of the lobby's own that the map has no domain
 *  for (Map, Metrics, SDK) no owner_domain can name: one the proposal puts there is there (Map's own numbers, which the
 *  map keeps under Foundation). */
const FROM = ['GET /api/v1/readings/evaluation'] as const
const ownOnly = (id: string | null) => DOMAINS.some(d => d.id === id && d.map === undefined)
const placeOf = (name: string, map: string | undefined, own?: string) => { if (own) return { domain: domainOf(map), category: own, from: FROM }; const p = proposedFor('number', name), domain = p?.category && ownOnly(p.domain) ? p.domain : domainOf(map); return { domain, ...(p?.category && p.domain === domain ? { category: p.category, proposed: p.proposed } : {}), from: FROM } }
const UNIT: Record<string, string> = { count: '', ratio: '%' }
const unitOf = (r: Row) => UNIT[r.unit ?? ''] ?? r.unit ?? ''
const valueOf = (r: Row) => (r.unit === 'ratio' ? Math.round(r.value! * 1000) / 10 : r.value!)
const clip = (t: string, n: number) => (t.length <= n ? t : `${t.slice(0, t.lastIndexOf(' ', n))} …`)
/** A name in words, then how it is counted. */
function meansOf(name: string, r: Row, n = 160): string {
  // Its domain's own words for it, before how it is worked out.
  if (r.definition?.means && n !== Infinity) return r.definition.means
  const rule = (r.definition?.rule ?? '').replace(/\s+/g, ' ').replace(/[.。]$/, '')
  return `${wordsFor(name) ? '' : `${name.replace(/_/g, ' ')}, `}${DAYS} days${rule ? `: ${clip(rule, n)}` : ''}`
}

/** How old a readout may be: it is of whole days that have ended, the last of them yesterday, which a change of the
 *  clocks makes an hour longer; and an hour to be read in. */
const WITHIN = 26 * 3600
/** Every reading a readout has. */
export function readingsIn(e: Evaluation): Reading[] {
  const by = new Map<string, Row[]>()
  for (const r of e.readings ?? []) by.set(r.name, [...(by.get(r.name) ?? []), r])
  return [...by].flatMap(([name, rows]): Reading[] => {
    const { whole, parts } = shapeOf(rows), one = rows[0]!, said = wordsFor(name) ?? {}, means = meansOf(name, one), full = meansOf(name, one, Infinity), about = { ...(full === means ? {} : { about: full }), ...(one.definition?.means ? {} : { rule: true as const }), ...(one.definition?.what_counts ? { counts: one.definition.what_counts } : {}), ...(one.better ? { better: one.better } : {}) }, at = placeOf(name, one.owner_domain, one.definition?.category)
    const list = { means: whole ? `${means} (each)` : means, form: isTime(one) ? 'events' as const : 'rows' as const, ...at, within: WITHIN }
    return [...(whole ? [{ id: name, ...said, means, ...about, form: 'number' as const, ...at, within: WITHIN }] : []), ...(parts.length ? [{ id: whole ? `${name}.rows` : name, ...said, ...list, ...about }] : [])]
  })
}

/** Why a number has no value. */
const whyNot = (r: Row) => r.note || (r.status === 'too_few' ? `${r.samples ?? 0} samples, and it takes ${r.min_samples}` : 'it is not measured')
const said = (r: Row) => inAmount(valueOf(r), unitOf(r))
/** What a standard of a line's ledger sets it, by the standard's id. */
const goalOf = (r: Row): { goal: Goal } | null => (r.standard && r.better && r.target != null ? { goal: { by: r.standard, better: r.better, to: r.unit === 'ratio' ? Math.round(r.target * 1000) / 10 : r.target } } : null)
const textOf = (r: Row) => [...new Set(labelsOf(r).map(([, v]) => v))].filter(v => v && v.length <= 60).slice(0, 2).join(', ') || r.name.replace(/_/g, ' ')
/** One reading's answer, from a readout that has it; it throws when there is none, saying why. */
export function answerIn(id: string, e: Evaluation): Answer {
  const rows = (e.readings ?? []).filter(r => r.name === nameOf(id)), { whole, parts } = shapeOf(rows), at = e.window?.to ?? rows[0]?.window?.to ?? ''
  if (!rows.length) throw new Error('the platform keeps no such reading now')
  if (whole && !id.endsWith('.rows')) {
    // It answered, and has nothing to count yet: no failure, and not red (sdk-audit m_01M9HZBTB7 C).
    if (whole.value == null) throw new NothingYet(whyNot(whole))
    return { form: 'number', at, value: valueOf(whole), ...(unitOf(whole) ? { unit: unitOf(whole) } : {}), ...goalOf(whole) }
  }
  const known = parts.filter(r => r.value != null).sort((a, b) => b.value! - a.value!)
  if (!known.length) throw new NothingYet(parts[0] ? whyNot(parts[0]) : 'it has no parts now')
  if (isTime(known[0]!)) return { form: 'events', at, events: known.map(r => ({ at: new Date(r.value! * 1000).toISOString(), text: textOf(r) })) }
  // A row that a standard sets a goal says whether it is right; of one that none does, nothing is known.
  const by = [...new Set(known.flatMap(r => (r.met == null ? [] : r.standard ?? [])))]
  return { form: 'rows', at, ...(by.length ? { goal: { by: by.join(', ') } } : {}), rows: known.map(r => ({ id: `${labelsOf(r).map(x => x.join('=')).join(',')}`, text: textOf(r), aside: said(r), ...(r.unit === 'days' ? { days: r.value! } : {}), ...(r.met != null ? { bad: !r.met } : {}) })) }
}
