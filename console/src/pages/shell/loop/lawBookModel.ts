import type { LawStep, RegisterLaw } from '@/api/lawRegister'
import { shortActor } from '@/lib/delivery/releaseWindowWords'
import { gradedDay } from '@/pages/shell/owner/auditConclusionsModel'

/*
 * Laws · In force as a book: a contents of the laws by level, and one law read at a time with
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

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** What a law applies to (its scope: 全系统, 域:…, 领域:…, 环境:…, 动作:…) and its topic. */
export const lawScope = (l: RegisterLaw): string | null => str(l.frame?.scope)
export const lawSubject = (l: RegisterLaw): string | null => str(l.frame?.subject)
/** Which line carries it out (the framework's executor field), when the law says. */
export const lawExecutor = (l: RegisterLaw): string | null => str(l.frame?.executor)

/** The values present, most laws first; a law without one is left out. */
export function presentValues(laws: readonly RegisterLaw[], of: (l: RegisterLaw) => string | null): [string, number][] {
  const n = new Map<string, number>()
  for (const l of laws) { const v = of(l); if (v) n.set(v, (n.get(v) ?? 0) + 1) }
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}

/** The groups with only the laws that match the picked scope and topic. */
export function filterGroups(groups: readonly LawLevelGroup[], scope: string | null, subject: string | null, executor: string | null = null): LawLevelGroup[] {
  return groups.map(g => ({ ...g, laws: g.laws.filter(l => (!scope || lawScope(l) === scope) && (!subject || lawSubject(l) === subject) && (!executor || lawExecutor(l) === executor)) })).filter(g => g.laws.length > 0)
}

/** A signed grade's tag: who graded it and on which day, as the platform records it (grade_by, grade_at); empty when unsigned. */
export function gradeSign(s: Pick<LawStep, 'grade_by' | 'grade_at'>): string {
  const day = s.grade_at ? gradedDay(s.grade_at) : ''
  return [s.grade_by ? `by ${shortActor(s.grade_by)}` : '', day].filter(Boolean).join(' · ')
}

/** A legacy grade's tag: judged on an older text of the standard, signed like any grade, and for a note-line grade its version. */
export function gradeAge(s: Pick<LawStep, 'grade_by' | 'grade_at' | 'version'>): string {
  return ['older text', gradeSign(s), s.version ? `v${s.version}` : ''].filter(Boolean).join(' · ')
}
