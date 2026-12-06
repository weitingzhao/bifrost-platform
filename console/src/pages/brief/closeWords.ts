/*
 * The words the plan page reads delivery and effect in, in one place (task m_01M9557W4D and its change of shape,
 * 10-cockpit/I24). Two lists that never mix: the punch list (Closes when) says per item whether the work is delivered,
 * within the round; Observations says per standard whether it works once live, across rounds, by its due date.
 * Every card and legend reads these; no card words either any other way.
 */

import type { CardState, Mark } from './cards/cardTypes'
import type { MovingFacts, PlanCondition } from './planView'

export type PunchKind = 'accepted' | 'on PROD' | 'audit short' | 'more to come' | 'waits on' | 'in progress' | 'not started' | 'blocked'
export type EffectKind = 'met' | 'not met' | 'verifying' | 'overdue' | 'no number yet' | 'no reading' | 'not shipped yet'

/** The punch list's states, each with its tick: done, half, open. */
export const PUNCH_WORDS: { kind: PunchKind; word: string; means: string }[] = [
  { kind: 'accepted', word: '✓ accepted', means: 'on PROD and the audit accepted it' },
  { kind: 'on PROD', word: '◐ on PROD · not accepted', means: 'on PROD, no audit conclusion yet' },
  { kind: 'audit short', word: '◐ on PROD · audit: partly / not met', means: 'its commits are on PROD; the audit concluded it partly met or not met (what is short: its conclusion, in the title)' },
  { kind: 'more to come', word: '◐ on PROD · more to come', means: 'every commit so far is on PROD; the line says more is to come' },
  { kind: 'waits on', word: '◐ on PROD · waits on <item>', means: 'every commit of its own is on PROD; it waits on an item another line delivers' },
  { kind: 'in progress', word: '○ k of n commits on PROD', means: 'being done; that many of its commits reached PROD' },
  { kind: 'not started', word: '○ not started', means: 'no commit of it on PROD and nothing waiting' },
  { kind: 'blocked', word: '! blocked', means: 'waits on someone, until the date it names' },
]
export const PUNCH_RULE = 'The round closes when every row is ticked (accepted). How the work does once live is read in Observations.'

/** Observations' states, one per standard. */
export const EFFECT_WORDS: { kind: EffectKind; word: string; means: string }[] = [
  { kind: 'met', word: 'met', means: 'its reading meets the target, or the audit concluded it does' },
  { kind: 'not met', word: 'not met', means: 'its reading has a number short of the target' },
  { kind: 'verifying', word: 'verifying · due <date>', means: 'delivered, and the day it is judged has not come' },
  { kind: 'overdue', word: 'overdue', means: 'past its verify date and still not met' },
  { kind: 'no number yet', word: 'no number yet', means: 'a reading is bound but has no number yet' },
  { kind: 'no reading', word: 'no reading', means: 'no reading is bound; the audit concludes on it' },
  { kind: 'not shipped yet', word: 'not shipped yet', means: 'its delivery is not in yet; not counted' },
]
export const OBSERVE_RULE = 'Judged by due date, across rounds; it does not hold a round. Met counts only standards whose delivery is in.'

export type PunchState = { kind: PunchKind; text: string; mark: Mark; tick: '✓' | '◐' | '○' | '!'; /** Acceptance not served: on PROD, accepted or not is not measured. */ owed?: boolean; /** The row's title, when the state has more to say than its words. */ why?: string }

const DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })
const day = (iso: string) => DAY.format(new Date(iso))
// The audit read the item short (warn) or failed: marked so whatever its tick, as the ledger reads it.
const auditMark = (f: MovingFacts, else_: Mark): Mark => (f.status === 'fail' ? 'you' : f.status === 'warn' && !f.overdue ? 'idle' : else_)

export function punchOf(f: MovingFacts): PunchState {
  // The audit's acceptance ticks the row whatever the commits read (PROD 12-06 R2: I14 accepted, read 0 of 7 commits).
  if (f.acceptedAt) return { kind: 'accepted', text: 'accepted', mark: auditMark(f, 'done'), tick: '✓' }
  // The audit concluded 部分 or 没达到: its word wins over the commit count (CoS task m_01M95J0PNG: I20 fell back to
  // "32 of 32 commits" once the audit read it partly, the ledger then dropping its stage).
  if (f.audit) {
    const live = f.shipped || (f.progress != null && f.progress.total > 0 && f.progress.done >= f.progress.total)
    const why = `the audit concluded ${f.audit.verdict}; what is short: ${f.audit.ref ? `its conclusion ${f.audit.ref}` : 'the ledger serves no conclusion ref'}`
    return { kind: 'audit short', text: `${live ? 'on PROD · ' : ''}audit: ${f.audit.verdict}`, mark: f.audit.verdict === 'not met' ? 'you' : 'idle', tick: live ? '◐' : '○', why }
  }
  if (f.shipped) {
    if (f.acceptedAt === undefined) return { kind: 'on PROD', text: 'on PROD', mark: auditMark(f, 'doing'), tick: '◐', owed: true }
    if (f.acceptedAt) return { kind: 'accepted', text: 'accepted', mark: auditMark(f, 'done'), tick: '✓' }
    return { kind: 'on PROD', text: 'on PROD · not accepted', mark: auditMark(f, 'waiting'), tick: '◐' }
  }
  // The until is the row's own column; the state names whom it waits on only.
  if (f.status === 'boundary') return { kind: 'blocked', text: `blocked · ${f.waitingOn ?? 'who: not written'}`, mark: 'waiting', tick: '!' }
  if (f.more != null) return { kind: 'more to come', text: 'on PROD · more to come', mark: auditMark(f, 'doing'), tick: '◐' }
  if (f.waitsOn?.length) return { kind: 'waits on', text: `on PROD · waits on ${f.waitsOn.join(', ')}`, mark: auditMark(f, 'waiting'), tick: '◐' }
  if (f.progress && f.progress.done > 0) return { kind: 'in progress', text: `${f.progress.done} of ${f.progress.total} commits on PROD`, mark: auditMark(f, 'doing'), tick: '○' }
  if (f.status === 'pending' || f.status === 'warn' || f.status === 'fail') return { kind: 'in progress', text: f.progress ? `0 of ${f.progress.total} commits on PROD` : 'in progress', mark: auditMark(f, 'doing'), tick: '○' }
  return { kind: 'not started', text: 'not started', mark: 'todo', tick: '○' }
}

/** Delivered: every item moving it is on PROD and, where acceptance is served, accepted. owed: acceptance not served. */
export function deliveryOf(c: PlanCondition): { delivered: boolean; owed: boolean } {
  const fs = c.facts ?? []
  if (!fs.length) return { delivered: false, owed: false }
  return { delivered: fs.every(f => f.shipped && f.acceptedAt !== null), owed: fs.some(f => f.shipped && f.acceptedAt === undefined) }
}

export type EffectState = { kind: EffectKind; text: string; mark: Mark; hatch?: boolean; /** The number beside the word (0.3 of 0.5). */ detail?: string; due: string | null }

/** Not delivered first (not counted); met wins; a delivered standard is judged by its date; then by its reading. */
export function effectOf(c: PlanCondition, now: number): EffectState {
  if (!deliveryOf(c).delivered) {
    const x = observeOf(c, now, 'of')
    return { kind: 'not shipped yet', text: 'not shipped yet', mark: 'none', due: x.due, ...(x.detail ? { detail: x.detail } : {}) }
  }
  return observeOf(c, now, 'of')
}

/** The observation alone, whether or not its delivery is in (the owed page: delivery is the punch list's matter, task
 *  m_01M9557W4D part 2, CoS m_01M95ENXB6): met, not met, verifying · due, overdue, no number yet, no reading. The
 *  number beside it reads "<value> vs <target>" there. */
export function observeOf(c: PlanCondition, now: number, join: 'of' | 'vs' = 'vs'): EffectState {
  const fs = c.facts ?? []
  const dues = fs.filter(f => f.shipped && f.verifyDue).map(f => f.verifyDue!).sort()
  const due = dues[0] ?? c.expectedBy ?? null
  const detail = c.value != null && c.target != null ? { detail: `${c.value} ${join} ${c.target}` } : {}
  const s = c.status
  if (s === 'ok') return { kind: 'met', text: 'met', mark: 'done', due, ...detail }
  if (fs.some(f => f.overdue) || (s === 'warn' && due != null && Date.parse(due) < now)) return { kind: 'overdue', text: 'overdue', mark: 'idle', due, ...detail }
  const ahead = dues.filter(d => Date.parse(d) >= now)
  if (ahead.length) return { kind: 'verifying', text: `verifying · due ${day(ahead[0])}`, mark: 'doing', due: ahead[0], ...detail }
  if (s === 'fail' || s === 'warn' || s === 'partial') return { kind: 'not met', text: 'not met', mark: 'you' as CardState, due, ...detail }
  if (c.target != null) return { kind: 'no number yet', text: 'no number yet', mark: 'none', due }
  return { kind: 'no reading', text: 'no reading', mark: 'none', hatch: true, due }
}
