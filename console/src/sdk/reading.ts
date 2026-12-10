import { upTo } from './widget'
import { inAmount } from './words'

/*
 * What a system can be asked, and the five forms it answers in: a number, rows, steps, a series, events. A widget knows
 * the form and never the system. One that did not answer is not read, and why; it is never 0.
 */

export const FORMS = ['number', 'rows', 'steps', 'series', 'events'] as const
/** What a number is to reach, kept by the system where whoever set it can be looked up (by); a widget sets none. Of rows,
 *  nothing wrong with any of them. */
export type Goal = { by: string; better?: 'higher' | 'lower'; to?: number }
export type Answer = { /** When it was so. */ at: string; goal?: Goal } & (
  /** A number; of: of how many. */
  | { form: 'number'; value: number; of?: number; unit?: string }
  /** bad: whether something is wrong with it, where it says. days: how long it has waited. */
  | { form: 'rows'; rows: { id?: string; text: string; aside?: string; days?: number; bad?: boolean }[] }
  /** at: which step it is at, counted from 0. */
  | { form: 'steps'; steps: string[]; runs: { id?: string; text: string; step: number; seconds?: number; state: 'moving' | 'waiting' | 'stopped' }[] }
  | { form: 'series'; unit?: string; points: { at: string; value: number | null }[] }
  | { form: 'events'; events: { at: string; text: string; bad?: boolean }[] }
)
/** One thing a system can be asked: what it means, the form it answers in, and the domain it comes from; name and ask:
 *  what a person calls it, and the words they ask it in.
 *  within: how old, in seconds, its answer may be; past that it is late, shown and not counted. Left out, nothing is said of it. */
export type Reading = { id: string; name?: string; ask?: readonly string[]; means: string; form: (typeof FORMS)[number]; domain: string | null; within?: number }
/** What a person calls it. */
export const calledIn = (r: Pick<Reading, 'id' | 'name'>): string => r.name ?? r.id.replace(/[-_./]/g, ' ')
/** What was read of one, and which it is. */
export type Read = { ok: true; answer: Answer; of?: Pick<Reading, 'id' | 'name' | 'means' | 'within'> } | { ok: false; why: string }

const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x)
const list = (x: unknown, each: (r: Record<string, unknown>) => boolean) => Array.isArray(x) && x.every(r => r != null && typeof r === 'object' && each(r as Record<string, unknown>))
const when = (x: unknown) => typeof x === 'string' && !Number.isNaN(Date.parse(x))
const IS: Record<(typeof FORMS)[number], [(a: Record<string, unknown>) => boolean, string]> = {
  number: [a => num(a.value) && (a.of === undefined || (num(a.of) && (a.of as number) >= 0)), 'value, a number (and of, of how many)'],
  rows: [a => list(a.rows, r => typeof r.text === 'string' && !!r.text), 'rows, each with its text'],
  steps: [a => Array.isArray(a.steps) && a.steps.length > 0 && list(a.runs, r => typeof r.text === 'string' && Number.isInteger(r.step) && (r.step as number) >= 0 && (r.step as number) < (a.steps as unknown[]).length && ['moving', 'waiting', 'stopped'].includes(r.state as string)), 'steps, and runs each with its text, its step and its state'],
  series: [a => list(a.points, p => when(p.at) && (p.value === null || num(p.value))), 'points, each with when and a value'],
  events: [a => list(a.events, e => when(e.at) && typeof e.text === 'string' && !!e.text), 'events, each with when and its text'],
}
/** What is wrong with an answer, as the form it should be in; null: nothing. */
export function wrongAnswer(x: unknown, form: Reading['form']): string | null {
  const a = x as Record<string, unknown> | null
  if (a == null || typeof a !== 'object') return 'it answered nothing'
  if (a.form !== form) return `it answers as ${String(a.form)}, and says it answers as ${form}`
  if (!when(a.at)) return 'its answer does not say when it was so (at)'
  return IS[form][0](a) ? null : `its answer is no ${form}: that has ${IS[form][1]}`
}
/** How far two clocks may be apart. */
const APART = 5 * 60_000
/** What a reading answered, taken as it is or not at all. */
export function taken(r: Reading, x: unknown, now = Date.now()): Read {
  const no = wrongAnswer(x, r.form), a = x as Answer
  return no ? { ok: false, why: no } : Date.parse(a.at) > now + APART ? { ok: false, why: `it says it was so at ${a.at}, which has not come yet` } : { ok: true, answer: a, of: r }
}
/** Why what was read is too old to count; null: it is not, or nobody said how old it may be. */
export function lateIn(r: Read, now: number): string | null {
  if (!r.ok || r.of?.within === undefined || now - Date.parse(r.answer.at) <= r.of.within * 1000) return null
  return `it is of ${upTo(Date.parse(r.answer.at), now)}, and may be at most ${inAmount(r.of.within, 'seconds')} old`
}
/** A reading, read: its answer, or why there is none. */
export async function readOf(r: Reading, ask: (id: string) => Promise<unknown>): Promise<Read> {
  try { return taken(r, await ask(r.id)) } catch (e) { return { ok: false, why: e instanceof Error ? e.message : String(e) } }
}
