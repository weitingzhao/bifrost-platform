import type { Read } from './briefCells'

/** The ledger's wait graph over every line (GET /api/v1/agentrt/ledger/lines, structure): waits that close a cycle,
 *  waits nobody owns, and pairs of lines waiting on each other. A cycle may come as a list of item ids or as
 *  {items|ids}; nested lists are flattened. */
export type LedgerStructure = {
  wait_cycles?: unknown[]
  seat_wait_pairs?: { lines: string[]; items?: string[][] }[]
  waits_unowned?: { count?: number; ids?: string[] }
}

/** One line's part of the wait graph, for its plan: null fields were not served. */
export type PlanWaits = {
  /** Every cycle with an item of this line in it, as full ids. */
  cycles: string[][]
  /** This line's items in a cycle (short ids). */
  inCycle: string[]
  /** This line's items waiting on something nobody owns (short ids). */
  unowned: string[]
  /** The pairs of lines waiting on each other that this line is one of. */
  pairs: { other: string; mine: string[]; theirs: string[] }[]
}

const idsOf = (c: unknown): string[] => {
  if (typeof c === 'string') return [c]
  if (Array.isArray(c)) return c.flatMap(idsOf)
  if (c && typeof c === 'object') {
    const o = c as { items?: unknown; ids?: unknown }
    return idsOf(o.items ?? o.ids ?? [])
  }
  return []
}
const short = (id: string) => id.slice(id.lastIndexOf('/') + 1)

export function waitsOf(read: Read<{ structure?: LedgerStructure }> | undefined, line: string): PlanWaits | null {
  if (!read?.ok || !read.data.structure) return null
  const s = read.data.structure
  const mine = (id: string) => id.startsWith(`${line}/`)
  const cycles = (s.wait_cycles ?? []).map(idsOf).filter(c => c.some(mine))
  const pairs = (s.seat_wait_pairs ?? []).filter(p => p.lines.includes(line)).map(p => {
    const at = p.lines.indexOf(line)
    return { other: p.lines[1 - at] ?? '', mine: (p.items?.[at] ?? []).map(short), theirs: p.items?.[1 - at] ?? [] }
  })
  return {
    cycles,
    inCycle: [...new Set(cycles.flat().filter(mine).map(short))],
    unowned: (s.waits_unowned?.ids ?? []).filter(mine).map(short),
    pairs,
  }
}
