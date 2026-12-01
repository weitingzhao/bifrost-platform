import type { RegisterLaw } from '@/api/lawRegister'

/*
 * Laws · In force as a book (design log 2026-12-01): a contents of the laws by level, and one law read at a time with
 * its clauses apart. A law's text is one string: its title is what comes before the first clause (or its first
 * sentence), and its clauses start with a Chinese numeral and 、 ("一、…", "二、…").
 */

const CLAUSE = /(?=(?:^|\s)[一二三四五六七八九十]{1,3}、)/

export type LawClause = { mark: string | null; text: string }

/** The law's title: the text before its first clause, else its first sentence. */
export function lawTitle(text: string): string {
  const head = text.split(CLAUSE)[0]?.trim() ?? ''
  const first = (head || text).split(/(?<=[。；;])/)[0]?.trim() ?? text
  return first.replace(/[。；;]$/, '')
}

/** The law's body after its title, clause by clause; a law without numbered clauses is one clause without a mark. */
export function lawClauses(text: string): LawClause[] {
  const parts = text.split(CLAUSE).map(p => p.trim()).filter(Boolean)
  const title = lawTitle(text)
  const out: LawClause[] = []
  for (const [i, p] of parts.entries()) {
    const m = /^([一二三四五六七八九十]{1,3})、\s*/.exec(p)
    if (m) out.push({ mark: m[1], text: p.slice(m[0].length) })
    else {
      // The part before the first clause: drop the title from it; what is left is a preamble.
      const rest = i === 0 ? p.replace(title, '').replace(/^[。；;\s]+/, '') : p
      if (rest) out.push({ mark: null, text: rest })
    }
  }
  return out
}

export type LawLevelGroup = { level: number | null; name: string; meaning: string; laws: RegisterLaw[] }

/** The laws in force by level, in the framework's order; laws without a level last. */
export function lawsByLevel(laws: readonly RegisterLaw[], levels: readonly { level: number; name: string; meaning: string }[] | undefined): LawLevelGroup[] {
  const inForce = laws.filter(l => l.state === '现行')
  const groups: LawLevelGroup[] = (levels ?? []).map(lv => ({ level: lv.level, name: lv.name, meaning: lv.meaning, laws: inForce.filter(l => l.frame?.level === lv.level) }))
  const none = inForce.filter(l => typeof l.frame?.level !== 'number')
  if (none.length > 0) groups.push({ level: null, name: 'Level missing', meaning: 'In force, but its level is not filled in.', laws: none })
  return groups.filter(g => g.laws.length > 0)
}
