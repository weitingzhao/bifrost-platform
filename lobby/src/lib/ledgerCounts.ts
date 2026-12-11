/**
 * The ledger counts probe (10-cockpit/I41, standard S18): the lines of console/src that count ledger entries or work
 * out a share of them, where the page should read what the ledger serves (items_delivered, percent_delivered,
 * left_ids, ready_to_close, by_state, measured_by) and say "reading" while any item is unread. Target 0. A report,
 * never a gate: scripts/ledger-counts.ts prints it and exits 0.
 *
 * Counted: the files that read the ledger's models (they import lineBlocks or planView), tests left out, and the two
 * that hold CI readings only (briefCells, briefModel). In them, a line that is not a comment and either filters a row
 * by a ledger field and takes the length (delivered, done, status, shipped, accepted, the ledger's verification words) or divides and scales to
 * a percent.
 */
export type CountLine = { file: string; line: number; text: string; kind: 'count' | 'percent' }
export type LedgerCounts = { files: number; lines: number; found: CountLine[] }

const READS_LEDGER = /from '(?:\.\.?\/)+(?:pages\/brief\/)?(?:lineBlocks|planView)'/
const NOT_LEDGER = new Set(['pages/brief/briefCells.ts', 'pages/brief/briefModel.ts'])
const COUNT = /\.filter\(\s*\(?(\w+)\)?\s*=>[^;]*?\b\1\.(?:\w+\.)?(?:delivered|done|status|shipped|accepted\w*|acceptedAt)\b[^;]*?\)\.length/
// A verification state counts only against the ledger's own words for it (5-approvals/I31): an order group's stage or a
// card's state (flow, due, who) is a heading, not the ledger's.
const STAGE = /\.filter\([^;]*?\.verification\??\.state\s*===?\s*'(?:verifying|overdue)'[^;]*?\)\.length/
const PERCENT = /\/\s*[\w.!?()]+\)\s*\*\s*100\b|\/\s*[\w.!?()]+\)\s*\*\s*1000\)\s*\/\s*10\b/

/** Whether a file under src is counted at all: source, not a test, not the CI-only two. */
export const counted = (file: string): boolean => /\.(ts|tsx)$/.test(file) && !/__tests__|\.test\./.test(file) && !NOT_LEDGER.has(file)

/** The lines of one file that count or take a share of ledger entries; null: the file does not read the ledger. */
export function linesOf(file: string, text: string): CountLine[] | null {
  if (!READS_LEDGER.test(text) && !/\/(lineBlocks|planView)\.ts$/.test(file)) return null
  const out: CountLine[] = []
  text.split('\n').forEach((l, i) => {
    const t = l.trim()
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return
    if (COUNT.test(l) || STAGE.test(l)) out.push({ file, line: i + 1, text: t.slice(0, 160), kind: 'count' })
    else if (PERCENT.test(l)) out.push({ file, line: i + 1, text: t.slice(0, 160), kind: 'percent' })
  })
  return out
}

export function ledgerCounts(files: { file: string; text: string }[]): LedgerCounts {
  const read = files.filter(f => counted(f.file)).map(f => linesOf(f.file, f.text)).filter((x): x is CountLine[] => x !== null)
  const found = read.flat()
  return { files: read.length, lines: found.length, found }
}
