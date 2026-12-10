/*
 * When what a read answered was worked out, as the answer itself says (captured, computed or generated at, as of). A page
 * says the age of its oldest number, which is not when its browser asked.
 */
const FIELDS = ['capturedAt', 'captured_at', 'computed_at', 'generated_at', 'as_of', 'read_at', 'taken_at'] as const

/** The time an answer says it is of, in ms; null when it says none. */
export function ownTime(body: unknown): number | null {
  if (!body || typeof body !== 'object') return null
  const ts = FIELDS.flatMap(f => { const v = (body as Record<string, unknown>)[f], t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isNaN(t) ? [] : [t] })
  return ts.length ? Math.min(...ts) : null
}
const ages = new Map<string, { own: number | null; came: number }>()
/** Kept as an answer comes in, by the read's path; the newest answer of a path is the one that counts. */
export const noteAge = (path: string, body: unknown, came = Date.now()): void => { ages.set(path, { own: ownTime(body), came }) }
/** The time the last answer of a path is of, no later than when it came in. */
export const ageOf = (path: string, cameIn: number): number => Math.min(cameIn, ages.get(path)?.own ?? cameIn)
/** The same for a path alone; null when nothing has come of it. */
export const timeOf = (path: string): number | null => { const a = ages.get(path); return a ? Math.min(a.came, a.own ?? a.came) : null }
