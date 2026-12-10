/*
 * A second way to the fact a widget states, worked out apart from the widget's own code (nothing here may import a
 * widget, a card or a block builder). sourceCheck.ts asks every way each hour on PROD and beside it what the widget
 * says; a widget whose number differs answers No to "Agrees with its source", and has no trust.
 */

/** A number the widget says beside the source's. said null: the line does not say it; source null: the source does not. */
export type Pair = { what: string; said: number | string | null; source: number | string | null }

/** The share a widget is counted by and the rows it lists, in its own words. */
export type Shown = { share?: { good: number; of: number }; rows?: readonly { text: string; aside: string }[] }

export type Way = {
  /** The platform's reads it is worked out from, as paths; another read than the widget's own where there is one. */
  reads: readonly string[]
  /** The bodies of those reads, in order; what the widget says ("13 firing. 0 critical, 9 warning …"); the clock; what it shows beside its words. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a body is read here by what it holds, with no type of the page's
  pairs: (bodies: readonly any[], line: string, now: number, shown?: Shown) => Pair[]
  /** For a widget that may have no number yet: whether its source has none either. Throws when the source was not read. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as pairs
  none?: (bodies: readonly any[]) => boolean
}

/** The number in a line where the pattern's first group is: "34,492 refused" → 34492. */
export function num(line: string, re: RegExp): number | null {
  const m = re.exec(line)?.[1]
  if (m == null) return null
  const n = Number(m.replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}
export const word = (line: string, re: RegExp): string | null => re.exec(line)?.[1] ?? null
