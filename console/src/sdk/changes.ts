import type { WidgetForm } from './form'

/*
 * What was done to a system's widgets by a call, and what a person says of it after: right, or put back (m_01M9GN49EC).
 * Nothing here is done; it says what is to be kept.
 */

/** A change as it is kept: by whom, for whose words, what was there before and what is there since. right: a person
 *  looked at change `of`, and nothing is different for it. */
export type Change = { n: number; at: string; by: string; words: string; did: 'put in' | 'change' | 'take out' | 'put back' | 'right'; id: string; before: WidgetForm | null; after: WidgetForm | null; checks: string[]; /** The change it puts back, or says is right. */ of?: number }

/** Those that changed something. */
const made = (changes: readonly Change[]) => changes.filter(c => c.did !== 'right')
/** The last change of a widget; 0: none. */
export const lastOf = (changes: readonly Change[], id: string): number => made(changes).filter(c => c.id === id).at(-1)?.n ?? 0

/** The forms there are after the changes, each by whoever changed it last. */
export function formsAfter(changes: readonly Change[]): WidgetForm[] {
  const at = new Map<string, WidgetForm>()
  for (const c of made(changes)) { if (c.after) at.set(c.id, { ...c.after, by: c.by }); else at.delete(c.id) }
  return [...at.values()]
}
/** A form as it is kept: who put it in is the change's. */
export const asKept = (f: WidgetForm | undefined): WidgetForm | null => { if (!f) return null; const { by: _, ...own } = f; return own }

type Said = { by: string; words?: string | undefined }
const next = (all: readonly Change[], c: Change, { by, words }: Said, did: Change['did']): Omit<Change, 'before' | 'after'> => ({ n: all.at(-1)!.n + 1, at: new Date().toISOString(), by, words: words?.trim() ?? '', did, id: c.id, checks: [], of: c.n })
/** The change that puts back what was there before another; a string: why it cannot be. */
export function puttingBack(all: readonly Change[], n: number, s: Said): Change | string {
  const c = made(all).find(x => x.n === n)
  if (!c) return `there is no change ${n}. ${all.length ? `The last is ${lastMade(all)}.` : 'Nothing has been changed.'}`
  if (JSON.stringify(asKept(formsAfter(all).find(f => f.id === c.id))) !== JSON.stringify(c.after)) return `${c.id} was changed since, by change ${lastOf(all, c.id)}; undo that one first.`
  return { ...next(all, c, s, 'put back'), before: c.after, after: c.before }
}
const lastMade = (all: readonly Change[]) => made(all).at(-1)?.n ?? 0
/** The word of a person that a change is right; null: it is said already. */
export function sayingRight(all: readonly Change[], n: number, s: Said): Change | null {
  const c = made(all).find(x => x.n === n)
  return c && !rightBy(all, n) ? { ...next(all, c, s, 'right'), before: c.before, after: c.after } : null
}
/** Who said a change is right; null: nobody yet. */
export const rightBy = (all: readonly Change[], n: number): Change | null => all.find(c => c.did === 'right' && c.of === n) ?? null

/** The fields of a form that a change made different, as it was and as it is. */
export function differs(c: Pick<Change, 'before' | 'after'>): { field: string; was: string; is: string }[] {
  if (!c.before || !c.after) return []
  const said = (v: unknown) => (v == null ? 'none' : Array.isArray(v) ? v.join('; ') : String(v)), a = c.before as Record<string, unknown>, b = c.after as Record<string, unknown>
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map(field => ({ field, was: said(a[field]), is: said(b[field]) }))
}
