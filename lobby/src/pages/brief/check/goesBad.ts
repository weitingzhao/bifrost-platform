import { scopeOf, type Widget } from 'bifrost-sdk/agents'
import { readScope } from '../agentText'
import { SPOILS, canGoBad } from '../spoil'
import { WIDGET_BLOCKS } from '../plugged'
import { widgetsIn } from './sourceCheck'

/*
 * Whether each widget can go bad, worked out from readings as they were read: the hourly check (scripts/lobby-check.ts)
 * hands it what it has just read, and keeps the answer with its report, so that nobody has to remember to work it out
 * again (sdk-audit m_01M9KKVPKT, 2); the test at merge hands it the readings saved (widgetSpoiled.test.ts). Each reading
 * is spoiled every way spoil.ts knows, and a widget whose number or state stays, or turns good, cannot go bad.
 * Nothing of a reading is kept: only, of each widget, true or false.
 */

/** A reading as it was read, by its path; null: it did not answer. */
export type Reads = ReadonlyMap<string, unknown>
export type WorkedOut = { by: Record<string, boolean>; why: Record<string, string>; unread: string[] }

export async function goesBadFrom(reads: Reads, now: number): Promise<WorkedOut> {
  const unread = new Set<string>(), asItIs = (b: unknown) => b
  const made = async (spoil: (b: unknown) => unknown): Promise<Map<string, Widget>> => {
    // A spoiled reading can ask for another that is not (a commit that is none).
    const get = async (path: string) => {
      if (!reads.has(path) && spoil === asItIs) unread.add(path)
      const b = reads.get(path)
      if (b == null) throw new Error('HTTP 503')
      return spoil(structuredClone(b))
    }
    const { all } = await readScope(scopeOf('#brief?lead=all')!, get, now)
    return new Map(widgetsIn(all).map(w => [w.id, w]))
  }
  const real = await made(asItIs)
  const broken = await Promise.all(Object.entries(SPOILS).map(async ([k, f]) => [k, await made(f)] as const))
  const said = WIDGET_BLOCKS.map(b => [b.id, canGoBad(real.get(b.id), Object.fromEntries(broken.map(([k, ws]) => [k, ws.get(b.id)])), b.reads.length > 0)] as const)
  const sorted = [...said].sort(([a], [b]) => (a < b ? -1 : 1))
  return {
    by: Object.fromEntries(sorted.flatMap(([id, x]) => (x.can == null ? [] : [[id, x.can]]))),
    why: Object.fromEntries(sorted.flatMap(([id, x]) => (x.can ? [] : [[id, x.why]]))),
    unread: [...unread].sort(),
  }
}

/** A reader that keeps what it read, by path, for goesBadFrom: what failed is kept as null. */
export function keeping<A extends unknown[]>(get: (path: string, ...more: A) => Promise<unknown>): { get: (path: string, ...more: A) => Promise<unknown>; reads: Map<string, unknown> } {
  const reads = new Map<string, unknown>()
  return {
    reads,
    get: async (path, ...more) => {
      try { const b = await get(path, ...more); if (!reads.has(path)) reads.set(path, structuredClone(b)); return b }
      catch (e) { if (!reads.has(path)) reads.set(path, null); throw e }
    },
  }
}
