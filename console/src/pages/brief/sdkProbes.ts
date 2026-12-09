/*
 * The SDK's probes (Owner 12-08: whether there is a probe and whether it has measured are two questions). Every
 * law_scan_ui_* reading the SDK page shows, with the Chicago day its scan landed on main (scripts/ui-blocks/scan.py,
 * git log -S on origin/main). A probe that landed on day D runs in the daily laws-checkup at 00:30 CT of D+1, and its
 * record reads as day D's the same morning (law_scan_* definition 4), so its first number shows on D+1.
 */

import type { BriefSources, Reading } from './briefCells'
import { CT_DAY } from './briefKit'
import { BOOK_CHECKS, BOOK_USES, type Population, SCAN_RULE } from './sdkBook'

/** The day each probe landed on main, from the SDK's book (sdk-checks.json), its one definition. */
export const PROBE_SINCE: Record<string, string> = Object.fromEntries([...BOOK_CHECKS, ...BOOK_USES].flatMap(c => (c.probe.since ? [[c.reading, c.probe.since]] : [])))

/**
 * Whether there is a probe, and whether it has measured: two questions, never one "not measured" (Owner 12-08).
 *   read      the probe sent a record; the number is its own
 *   waiting   the probe is on main and the platform knows its name, no record yet: the daily job (laws-checkup,
 *             06:30 UTC, 00:30 CT) runs it the night after it landed, and the readout shows it that morning: first
 *             is that day
 *   silent    first has passed by six hours with no record: the job or the scan failed, a fault, not a wait
 *   unknown   the platform's readout does not know the name: the probe's records would be refused
 */
export type ProbeState = 'read' | 'waiting' | 'silent' | 'unknown'
export type Probe = { state: ProbeState; first: number | null }
const DAY = 86_400_000
/** The first day the readout can show a probe that landed on `since` (CST: Dec is UTC-6). */
export const firstReading = (since: string) => Date.parse(`${since}T00:00:00-06:00`) + DAY
export function probeOf(rows: Reading[], since: string | undefined, now: number): Probe {
  if (rows.some(r => r.value != null)) return { state: 'read', first: null }
  if (!rows.length || !rows.some(r => r.definition)) return { state: 'unknown', first: null }
  const first = since ? firstReading(since) : null
  return { state: first != null && now > first + DAY / 4 ? 'silent' : 'waiting', first }
}

/** A probe that has not measured, in words: when its first reading is due, or that it is silent, or unknown. */
export function probeText(p: Probe): string {
  const day = p.first != null ? CT_DAY.format(new Date(p.first)) : null
  if (p.state === 'silent') return `probe silent: due ${day}`
  if (p.state === 'unknown') return 'probe unknown to the platform'
  return day ? `probe ready · first reading ${day}` : 'probe ready · no record yet'
}



/*
 * A probe is believed in three steps, in this order (Owner 12-08): it exists, it is right, then what it measured.
 *   Has       on main since a day, and the platform's readout knows its name (its records are not refused)
 *   Right     it counts the right thing: a test of it, with a case it must find (a probe that finds nothing fails;
 *             each scan.py probe was broken on 12-08 to return nothing and its test failed), and it sees the whole of
 *             what it counts: every one of them (the list it reads is the register itself), or checked against the
 *             map (routes in the code with no contract: GET /api/v1/catalog/capabilities off_map.routes), or a blind
 *             spot said in words
 *   Measured  its number, or when it is due; once read, a record under another rule version or from another
 *             checkout than the platform's says the probe drifted
 * A probe that is not right is shown so, whatever it measured.
 */
export type { Population } from './sdkBook'
export type ProbeMeta = { test: string; ci: boolean; looks: string; population: Population }
export { SCAN_RULE } from './sdkBook'
/** Each probe's test, what it looks at and how it sees the whole, from the SDK's book. */
export const PROBE_META: Record<string, ProbeMeta> = Object.fromEntries([...BOOK_CHECKS, ...BOOK_USES].map(c => [c.reading, { test: c.probe.test, ci: c.probe.ci, looks: c.probe.looks, population: c.probe.population }]))

export type Step = { ok: boolean | null; text: string; title?: string }
export type Ladder = { reading: string; has: Step; right: Step; measured: Step & { value: number | null } }

const day = (d: string) => CT_DAY.format(new Date(`${d}T12:00:00-06:00`))
const testName = (t: string) => t.split('::')[1] ?? t

/** The three steps of one probe, from its readout rows and, for the route probes, the map. */
export function ladderOf(reading: string, rows: Reading[], src: BriefSources, now: number): Ladder {
  const meta = PROBE_META[reading]
  const since = PROBE_SINCE[reading]
  const known = rows.some(r => r.definition)
  const has: Step = known
    ? { ok: true, text: since ? `on main since ${day(since)}` : 'a platform reading', title: `${reading}: the readout knows it (definition ${rows.find(r => r.definition)?.definition?.version ?? '?'})` }
    : { ok: false, text: 'unknown to the platform', title: `${reading}: the readout serves no definition, so its records would be refused` }
  let right: Step
  if (!meta) right = { ok: false, text: 'no test named', title: 'nothing shows it counts the right thing' }
  else {
    const caps = src.capabilities?.ok ? src.capabilities.data.off_map?.routes : undefined
    const sees = meta.population === 'whole' ? { ok: true, text: 'sees all' }
      : meta.population === 'map-routes'
        ? caps?.measured ? { ok: caps.count === 0, text: caps.count === 0 ? 'sees all (map: 0 off contracts)' : `misses ${caps.count} routes off contracts` } : { ok: null, text: 'whole not checked: the map not read' }
        : 'checked' in meta.population ? { ok: true, text: `sees all (${meta.population.checked})`, why: meta.population.by }
        : { ok: false, text: `blind: ${meta.population.blind}`, why: meta.population.why }
    right = { ok: sees.ok === true ? true : sees.ok === false ? false : null, text: `tested · ${sees.text}`,
      title: `${meta.looks}.${'why' in sees && sees.why ? ` ${'checked' in (meta.population as object) ? 'Whole' : 'Blind'}: ${sees.why}.` : ''} Test: ${meta.test} (a case it must find)${meta.ci ? '; CI runs it' : '; CI does not run it yet'}` }
  }
  const valued = rows.filter(r => r.value != null)
  const probe = probeOf(rows, since, now)
  let measured: Ladder['measured']
  if (valued.length) {
    const value = valued.reduce((n, r) => n + (r.value ?? 0), 0)
    const rule = valued.find(r => r.labels?.rule && r.labels.rule !== SCAN_RULE)?.labels?.rule
    const stale = valued.find(r => r.labels?.stale)?.labels?.stale
    measured = rule ? { ok: false, value, text: `${value} · probe drifted: rule ${rule}, main has ${SCAN_RULE}` }
      : stale ? { ok: false, value, text: `${value} · read another checkout (${stale})` }
      : { ok: true, value, text: String(Math.round(value)) }
  } else measured = { ok: probe.state === 'waiting' ? null : false, value: null, text: dueText(probe) }
  return { reading, has, right, measured }
}

/** The ladder of many probes, counted: how many exist, how many are right, how many measured (a number counted under
 *  an old rule or from another checkout is in no sum, so it is not measured: Owner 12-09, "2 of 2" over two old scans). */
export function ladderCount(ls: Ladder[]): { has: number; right: number; measured: number; of: number } {
  return { of: ls.length, has: ls.filter(l => l.has.ok).length, right: ls.filter(l => l.right.ok).length, measured: ls.filter(l => l.measured.ok === true).length }
}

export const testOf = (reading: string) => (PROBE_META[reading] ? testName(PROBE_META[reading]!.test) : null)

/** A probe with no number, in the fewest words: when it is due, since when it is silent, or unknown. */
export function dueText(p: Probe): string {
  const d = p.first != null ? CT_DAY.format(new Date(p.first)) : null
  return p.state === 'silent' ? `silent: due ${d}` : p.state === 'unknown' ? 'unknown to the platform' : d ? `due ${d}` : 'no record yet'
}
