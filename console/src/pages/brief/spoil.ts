import type { Widget } from './widgets/widget'

/*
 * Break it: a widget's real reading, saved (saveReading, scripts/save-widget-readings.mts) and then spoiled. One whose
 * number or state stays as it was, whatever becomes of its reading, or that reads as good where the reading is bad,
 * cannot go bad and is not to be believed (trust.ts). It knows no widget: each is spoiled the same way.
 */

type Walk = (v: string | number | boolean, key: string) => unknown
function walk(v: unknown, f: Walk, key = ''): unknown {
  if (Array.isArray(v)) return v.map(x => walk(x, f, key))
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, f, k)]))
  return v == null || typeof v === 'object' ? v : f(v as string | number | boolean, key)
}

/* ---------- what is saved ---------- */
/** Never saved, whatever it holds: what is in an account, and what somebody said. */
const PRIVATE = /account|position|balance|cash|margin|equity|pnl|sample|secret|token|password|email|phone/i
const PLAIN = /^[\w.:@/#%+=,-]{0,90}$/, STATE = /^[一-鿿]{1,5}$/
const WORDS = 'Words'
const kept = (s: string): string => (/^D?U\d{5,}$/.test(s) || /@.*\.|mbp|macbook/i.test(s) ? WORDS : PLAIN.test(s) || STATE.test(s) ? s.replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '0.0.0.0') : WORDS)
/** How many of a list are kept: all of a short one, else a few of each sort. */
const SHORT = 40, EACH = 3, MOST = 120
const SORTS = ['name', 'kind', 'type', 'scan', 'state', 'status', 'verdict', 'class', 'metric', 'node', 'domain']
const sortOf = (x: unknown, used: ReadonlySet<string>, at: string): string => {
  if (!x || typeof x !== 'object') return ''
  const o = x as Record<string, unknown>
  // A row that has something a widget asks for is not of a sort with one that has none of it (a link with asks open).
  const has = Object.keys(o).filter(k => used.has(`${at}.${k}`) && o[k] && typeof o[k] !== 'string').join(',')
  return `${SORTS.map(k => (typeof o[k] === 'string' ? o[k] : '')).join('|')}|${has}${o.labels ? sortOf(o.labels, used, `${at}.labels`) : ''}`
}
/** A reading that remembers which of its fields were asked for; used: their paths, a list's rows alike. */
export function watched<T>(v: T, used: Set<string>, at = ''): T {
  if (!v || typeof v !== 'object') return v
  const under = (k: string) => (Array.isArray(v) ? `${at}[]` : `${at}.${k}`)
  return new Proxy(v as object, {
    get: (o, k) => { const x = Reflect.get(o, k) as unknown; if (typeof k !== 'string' || typeof x === 'function') return x; used.add(under(k)); return watched(x, used, under(k)) },
    ownKeys: o => { for (const k of Reflect.ownKeys(o)) if (typeof k === 'string') used.add(under(k)); return Reflect.ownKeys(o) },
  }) as T
}
/** A reading as it is saved: the fields a widget asks for and no other, a few of each list's rows, and nobody's words. */
export function saveReading(v: unknown, used: ReadonlySet<string>, at = ''): unknown {
  if (typeof v === 'string') return kept(v)
  if (Array.isArray(v)) {
    const had = new Map<string, number>()
    const few = v.length <= SHORT ? v : v.filter(x => { const k = sortOf(x, used, `${at}[]`), n = had.get(k) ?? 0; had.set(k, n + 1); return n < EACH }).slice(0, MOST)
    return few.map(x => saveReading(x, used, `${at}[]`))
  }
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => used.has(`${at}.${k}`) && !PRIVATE.test(k)).map(([k, x]) => [kept(k), saveReading(x, used, `${at}.${k}`)]))
  return v
}

/* ---------- how it is spoiled ---------- */
const GOOD = /^(?:ok|up|good|green|healthy|running|ready|succeeded|success|passed|pass|met|connected|active|alive|online|synced|complete|completed|true|fresh|kept|done|due|draining|known|applied|达到)$/i
const FAULTY = /fail|err|stop|late|stale|down|miss|stuck|overdue|block|inhibit|refus|reject|dead|lost|degrad|silent|drift|broken/i
const WELL = /(?:^|_)(?:ok|up|good|healthy|ready|connected|delivered|done|met|passed|on_map|known)(?:$|_)/i
const worse = (): Walk => {
  let n = 0
  return (v, k) => {
    if (typeof v === 'boolean') return FAULTY.test(k)
    if (typeof v === 'number') return WELL.test(k) ? 0 : v
    if (GOOD.test(v)) return v === '达到' ? '没达到' : 'failed'
    // No two of anything are the same commit.
    return /^[0-9a-f]{7,40}$/.test(v) ? String(++n).padStart(v.length, '0') : v
  }
}
const TIMED = /(?:^|_)(?:at|ms|ts|since|until|time|day|days|hours|window|version|epoch)$/i
const numbers = (f: (n: number) => number): Walk => (v, k) => (typeof v === 'number' && !TIMED.test(k) ? f(v) : v)
const hollow = (v: unknown): unknown => (Array.isArray(v) ? [] : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, hollow(x)])) : v)

/** The ways a reading is spoiled. silent: it does not answer; blank: it answers nothing; the rest: it answers, and all it says is worse. */
export const SPOILS: Readonly<Record<string, (body: unknown) => unknown>> = {
  silent: () => { throw new Error('HTTP 503') },
  blank: () => ({}),
  hollow,
  down: b => walk(b, worse()),
  nobodys: b => walk(b, (v, k) => (/^(?:to|owner|assignee)$/i.test(k) ? '' : v)),
  none: b => walk(walk(b, worse()), numbers(() => 0)),
  many: b => walk(walk(b, worse()), numbers(n => n * 10 + 1000)),
}

/* ---------- what becomes of the widget ---------- */
const state = (w: Widget | undefined) => (w && w.value !== '–' ? JSON.stringify([w.value, w.unit, w.tone, w.met, w.stops?.length, w.share, w.fault, w.count]) : null)
const good = (w: Widget | undefined) => !!w && !w.dark && (w.met === true || w.tone === 'ok')
export type Broken = Readonly<Record<string, Widget | undefined>>
/** Whether a widget can go bad, and why not: null is not known, for its reading says nothing to spoil. real: as its saved
 *  reading makes it; undefined there is one with none saved. */
export function canGoBad(real: Widget | undefined, broken: Broken, reads: boolean): { can: boolean | null; why: string } {
  const says = (k: string) => `${broken[k]!.value} ${broken[k]!.unit}`, no = (why: string) => ({ can: false, why })
  if (!real || real.value === '–') return { can: null, why: 'its saved reading says nothing' }
  const moved = (k: string) => state(broken[k]) !== state(real)
  if (!reads) return { can: null, why: 'it reads nothing: its rows are a file' }
  if (broken.silent && broken.silent.value !== '–') return no(`its reading does not answer, and it says ${says('silent')}`)
  for (const k of ['blank', 'down']) if (moved(k) && good(broken[k])) return no(`its reading is ${k}, and it says ${says(k)}`)
  if (WORSE.some(k => moved(k) && !good(broken[k]))) return { can: true, why: '' }
  return !moved('hollow') ? { can: null, why: 'its saved reading is of nothing' } : no(`whatever its reading says, it says ${real.value} ${real.unit}`)
}
const WORSE = ['down', 'nobodys', 'none', 'many', 'hollow']

/** A reading to save in place of the one saved before: where its list is empty now and was not then, the one before is kept, for nothing can be spoiled in an empty list. */
export function keepFuller(now: unknown, before: unknown): unknown {
  const list = (v: unknown) => (v && typeof v === 'object' ? Object.values(v).filter(Array.isArray) : [])
  return list(before).some(l => l.length > 0) && list(now).every(l => l.length === 0) ? before : now
}
