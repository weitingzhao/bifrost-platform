/*
 * The words the plan page reads delivery and effect in, in one place (task m_01M9557W4D and its change of shape,
 * 10-cockpit/I24). Two lists that never mix: Delivered says per item whether its commits are on PROD, within the
 * round; Observations says per standard whether it works once live, across rounds, by its due date.
 * Every card and legend reads these; no card words either any other way.
 */

import type { CardState, Mark } from './cards/cardTypes'
import type { MovingFacts, PlanCondition } from './planView'

export type EffectKind = 'met' | 'not met' | 'verifying' | 'overdue' | 'no number yet' | 'no reading' | 'not shipped yet'

/** The Delivered card's words (task m_01M963PTXW): delivery alone, two ticks. Whether the work holds once live is
 *  the owed page's, behind the card's verify link. */
export const DELIVERY_WORDS: { word: string; means: string }[] = [
  { word: '✓ on PROD', means: 'every commit of it is on PROD' },
  { word: '☐ k of n commits on PROD', means: 'being done; that many of its commits reached PROD' },
  { word: '☐ on main, not on STG', means: 'its commits wait to land or to be released' },
  { word: '☐ more to come', means: 'its commits so far are on PROD; the line says more is to come' },
  { word: '☐ waits on <item>', means: 'its own commits are on PROD; it waits on an item another line delivers' },
  { word: '☐ blocked · <seat>', means: 'waits on that seat' },
  { word: '☐ not started', means: 'no commit of it on PROD yet' },
  { word: '☐ no commits · self-reported', means: 'no commit measures it; only the line\'s own word says how it lands' },
  { word: '☐ no commits · nothing measures it', means: 'no commit, reading or item measures it' },
]
export const DELIVERY_RULE = 'An item counts as delivered once every commit of it is on PROD.'

export type DeliveryState = { delivered: boolean; text: string; /** blocked, not started, in progress, partly on PROD, on PROD: the list's order. */ rank: number; title?: string }

/** A wait written as a sentence, named by its head: up to the first bracket, comma, colon or middle dot, so a
 *  "(thread:local_…)" after the seat's name never shows (I7); a sentence that starts with a separator stays whole. */
export function waitHead(w: string): string {
  const cut = w.search(/[（(，,：:；;·—]/)
  return (cut > 0 ? w.slice(0, cut) : w).trim() || w.trim()
}

/** An item's delivery alone. Delivered: every commit on PROD (or the ledger reads it done, or the audit reached it);
 *  an item the audit has not judged counts all the same. stage: the item's release stage words, when served. */
export function deliveryStateOf(f: MovingFacts, stage?: string | null): DeliveryState {
  const all = f.progress != null && f.progress.total > 0 && f.progress.done >= f.progress.total
  if (f.more != null) return { delivered: false, text: 'more to come', rank: 3, title: `own commits on PROD; still owed: ${f.more}` }
  if (f.waitsOn?.length) return { delivered: false, text: `waits on ${f.waitsOn.join(', ')}`, rank: 3, title: `own commits on PROD; waits on ${f.waitsOn.join(', ')}` }
  if (f.acceptedAt || f.shipped || all) return { delivered: true, text: 'on PROD', rank: 4 }
  if (f.status === 'boundary') {
    const on = f.waitOn?.[0]?.trim()
    const who = on ? (on === 'owner' ? 'you' : on.includes('/') ? on.slice(0, on.indexOf('/')) : on) : (f.waitingOn?.trim() ? waitHead(f.waitingOn) : 'who: not written')
    // Who, cut to 30: the line's whole wait sentence wrapped a row to five lines (PROD 12-06 14:58 CT, R2 I18); in full on hover.
    const short = who.length > 30 ? `${who.slice(0, 29)}…` : who
    return { delivered: false, text: `blocked · ${short}`, rank: 0, ...(f.waitingOn ? { title: f.waitingOn } : {}) }
  }
  if (stage) return { delivered: false, text: stage, rank: 2 }
  const unmeasured = noCommitsWord(f.measuredBy)
  if (unmeasured && !f.progress) return { delivered: false, text: unmeasured, rank: 1 }
  if (f.progress && f.progress.done > 0) return { delivered: false, text: `${f.progress.done} of ${f.progress.total} commits on PROD`, rank: 2 }
  if (f.progress) return { delivered: false, text: `0 of ${f.progress.total} commits on PROD`, rank: 1 }
  return { delivered: false, text: 'not started', rank: 1 }
}

/** An item no commit measures (the ledger's measured_by self or none, as served): it says so, not "not started"
 *  (CoS m_01M96DGJV5). Still an empty box, still counted, with the not-on-PROD rows. null: commits or more measure it. */
export function noCommitsWord(m: string | null | undefined): string | null {
  return m === 'self' ? 'no commits · self-reported' : m === 'none' ? 'no commits · nothing measures it' : null
}

/** The state's first word as a small tag in a design-system role (CoS m_01M96C3P2G): on PROD success, blocked danger,
 *  waits on warning, not started neutral; any other state is plain text. The ✓ and the empty box still say it. */
export type ToneRole = 'success' | 'danger' | 'warning' | 'neutral'
export function toneOf(state: string): { role: ToneRole; word: string } | null {
  if (state === 'on PROD' || state.startsWith('on PROD ·')) return { role: 'success', word: 'on PROD' }
  if (state.startsWith('blocked')) return { role: 'danger', word: 'blocked' }
  if (state.startsWith('waits on')) return { role: 'warning', word: 'waits on' }
  if (state.startsWith('not started')) return { role: 'neutral', word: 'not started' }
  if (state.startsWith('no commits')) return { role: 'neutral', word: 'no commits' }
  return null
}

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

const DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })
const day = (iso: string) => DAY.format(new Date(iso))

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
