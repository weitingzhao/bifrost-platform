/*
 * The words the plan page reads delivery in, in one place (task m_01M9557W4D, 10-cockpit/I24): per item, whether the
 * ledger reads it delivered. Every card and legend reads these; no card words it any other way. What is checked once
 * it is live is the ledger's verifying list, on the owed page.
 */

import type { MovingFacts } from './planView'

/** The Delivered card's words (task m_01M963PTXW): delivery alone, two ticks. Whether the work holds once live is
 *  the owed page's, behind the card's verify link. */
export const DELIVERY_WORDS: { word: string; means: string }[] = [
  { word: '✓ on PROD', means: 'the ledger reads it delivered: every commit live, what it waits on delivered, no more to come' },
  { word: '☐ k of n commits live', means: 'that many of its commits are live; where the rest wait follows' },
  { word: '☐ more to come', means: 'its commits so far are live; the line says more is to come' },
  { word: '☐ waits on <item>', means: 'its own commits are live; it waits on an item another line delivers' },
  { word: '☐ not started', means: 'no commit names it yet' },
  { word: '☐ no commits · self-reported', means: 'no commit measures it; only the line\'s own word says how it lands' },
  { word: '☐ no commits · nothing measures it', means: 'no commit, reading or item measures it' },
]
export const DELIVERY_RULE = 'An item counts as delivered when the ledger reads it so: from its commits alone, never from how it reads once live.'

export type DeliveryState = { delivered: boolean; text: string; /** The list's order: not started 1, some commits live 2, waiting or more to come 3, on PROD 4. */ rank: number; title?: string }

/** A wait written as a sentence, named by its head: up to the first bracket, comma, colon or middle dot, so a
 *  "(thread:local_…)" after the seat's name never shows (I7); a sentence that starts with a separator stays whole. */
export function waitHead(w: string): string {
  const cut = w.search(/[（(，,：:；;·—]/)
  return (cut > 0 ? w.slice(0, cut) : w).trim() || w.trim()
}

/** An item's delivery as the ledger reads it (I37): delivered or not from its commits alone, and why not, sorted into
 *  the Delivered card's words; the whole why on hover. The page infers nothing from status, stage or progress. */
export function deliveryStateOf(f: Pick<MovingFacts, 'delivery' | 'measuredBy' | 'waitingOn'>): DeliveryState {
  const dl = f.delivery
  if (!dl) return { delivered: false, text: 'delivery not measured', rank: 1, title: 'the ledger serves no delivery for it' }
  if (dl.delivered) return { delivered: true, text: 'on PROD', rank: 4, ...(dl.delivered_at ? { title: `delivered ${dl.delivered_at}` } : {}) }
  const why = dl.why?.trim() ?? ''
  const wait = f.waitingOn ? ` · waits on: ${f.waitingOn}` : ''
  const title = `${why || 'not delivered; the ledger says no why'}${wait}`
  const on = /^not delivered yet: (.+)$/.exec(why)
  if (on) return { delivered: false, text: `waits on ${on[1]}`, rank: 3, title }
  if (/more to come/.test(why)) return { delivered: false, text: 'more to come', rank: 3, title }
  // No commit yet but the line wrote whom it waits on: the head of that wait after the word (mockup v4,
  // 8-4-cadence/I1), cut at its first separator so the sentence and any thread id stay on hover (PROD 12-06 R2 I18).
  const head = f.waitingOn ? waitHead(f.waitingOn) : ''
  const who = head ? ` · waits on ${head.length > 24 ? `${head.slice(0, 23)}…` : head}` : ''
  if (/^no commit measures it/.test(why)) return { delivered: false, text: `${noCommitsWord(f.measuredBy) ?? 'no commits · nothing measures it'}${who}`, rank: 1, title }
  if (/^no commit names /.test(why)) return { delivered: false, text: `not started${who}`, rank: 1, title }
  const live = /^(\d+) of (\d+) commits live(?:: (.+))?$/.exec(why)
  if (live) return { delivered: false, text: `${live[1]} of ${live[2]} commits live${live[3] ? ` · ${live[3]}` : ''}`, rank: Number(live[1]) > 0 ? 2 : 1, title }
  return { delivered: false, text: why || 'not delivered', rank: 1, title }
}

/** An item no commit measures (the ledger's measured_by self or none, as served): it says so, not "not started"
 *  (CoS m_01M96DGJV5). Still an empty box, still counted, with the not-on-PROD rows. null: commits or more measure it. */
export function noCommitsWord(m: string | null | undefined): string | null {
  return m === 'self' ? 'no commits · self-reported' : m === 'none' ? 'no commits · nothing measures it' : null
}

/** The state's first word as a small tag in a design-system role (CoS m_01M96C3P2G): on PROD success, waits on
 *  warning, not started and no commits neutral; any other state is plain text (the ledger's delivery has no blocked, I37). The ✓ and the empty box still say it. */
export type ToneRole = 'success' | 'danger' | 'warning' | 'neutral'
export function toneOf(state: string): { role: ToneRole; word: string } | null {
  if (state === 'on PROD' || state.startsWith('on PROD ·')) return { role: 'success', word: 'on PROD' }
  if (state.startsWith('waits on')) return { role: 'warning', word: 'waits on' }
  if (state.startsWith('not started')) return { role: 'neutral', word: 'not started' }
  if (state.startsWith('no commits')) return { role: 'neutral', word: 'no commits' }
  return null
}
