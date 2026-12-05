import { viewerRead } from '@/api/approvals'
import { readThroughEngine } from '@/api/engineGroupRead'

/*
 * The lines' ledgers as the platform keeps them (GET /api/v1/agentrt/ledger/lines): each line's goals, standards and
 * items under fixed ids (<line>/G1, /S1, /I1), written only by the seat that sits the line, each version with who wrote
 * it and when. An item's state is never written: the platform computes it from the commits whose Work trailer names
 * the item and from the audit's conclusions about it. So these counts are the system's, not the line's own word.
 */

/** One line on the all-lines read: open items by computed state, how many are done, and the line's last signs. */
export type LedgerLine = {
  id: string
  goal: string
  counts: Record<string, number>
  unmeasured: number
  items: number
  done: number
  last_evidence_at: string | null
  last_write_at: string
  liveness: { thread?: string; lamp: string; reason: string; last_status_at: string | null; last_commit_at: string | null; last_ledger_at: string | null }
}

export type LedgerLines = { lines: LedgerLine[]; computed_at: string; window?: string }

export async function fetchLedgerLines(): Promise<LedgerLines> {
  const body = await readThroughEngine('agents', 'ledger-lines', {}, async () =>
    await (await viewerRead('Line ledgers', '/api/v1/agentrt/ledger/lines')).json() as Partial<LedgerLines>)
  if (!Array.isArray(body.lines)) throw new Error('Line ledgers: incomplete answer')
  return { lines: body.lines, computed_at: body.computed_at ?? '', window: body.window }
}

/** The ledger of the line a status or a session belongs to: by the charter the seat declares, else by the ledger's thread. */
export function ledgerOf(lines: readonly LedgerLine[] | undefined, charter: string | undefined, session: string): LedgerLine | undefined {
  if (!lines) return undefined
  return (charter ? lines.find(l => l.id === charter) : undefined)
    ?? lines.find(l => l.liveness?.thread === session || l.liveness?.thread === `thread:${session}`)
}

/** The line's computed standing in one phrase: done, open, and how many of the open the platform cannot measure. */
export function ledgerText(l: LedgerLine): string {
  const open = `${l.items} open`
  return `${l.done} done · ${open}${l.unmeasured > 0 ? ` (${l.unmeasured} unmeasured)` : ''}`
}

/** One line's page (GET /agentrt/ledger/lines/{line}), the part read here: the Work ids its items name. */
export type LedgerLineDetail = { id: string; items: { id: string; work?: string[] }[]; done?: { recent?: { id: string; work?: string[] }[] } }

export async function fetchLedgerLine(id: string): Promise<LedgerLineDetail> {
  const body = await readThroughEngine('agents', 'ledger-line', { line: id }, async () =>
    await (await viewerRead('Line ledger', `/api/v1/agentrt/ledger/lines/${encodeURIComponent(id)}`)).json() as Partial<LedgerLineDetail>)
  if (!Array.isArray(body.items)) throw new Error('Line ledger: incomplete answer')
  return { id: body.id ?? id, items: body.items, done: body.done }
}

/** The line's lanes: every Work id its open and recently done items name. */
export const workOf = (d: LedgerLineDetail | undefined): string[] =>
  d ? [...new Set([...d.items, ...(d.done?.recent ?? [])].flatMap(i => i.work ?? []))] : []
