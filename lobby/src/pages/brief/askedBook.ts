/*
 * What was asked of the platform, written down as it is asked, by the page and by whoever reads its words.
 */

/** One request: the platform's path (as), when it was answered, in how many ms, and what came of it. */
export type Part = { as: string; at: number; took?: number; why?: string; body?: unknown }
/** Kept by the address of the read it was made for, the last of each path. */
export type Book = { note: (read: string, part: Part) => void; of: (read: string) => Part[] }
export function bookOf(): Book {
  const all = new Map<string, Map<string, Part>>()
  return {
    note: (read, part) => { const m = all.get(read) ?? new Map<string, Part>(); m.set(part.as, part); all.set(read, m) },
    of: read => [...all.get(read)?.values() ?? []],
  }
}
/** Asks, and writes down what came of it. */
export async function noted<T>(book: Book | undefined, read: string, as: string, ask: () => Promise<T>, left = () => false): Promise<T> {
  const from = Date.now()
  try { const body = await ask(); book?.note(read, { as, at: Date.now(), took: Date.now() - from, body }); return body } catch (e) {
    if (!left()) book?.note(read, { as, at: Date.now(), took: Date.now() - from, why: e instanceof Error ? e.message : String(e) })
    throw e
  }
}
