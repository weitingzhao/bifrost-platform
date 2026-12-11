import type { HandedTask } from './handedOut'
import type { PlanItem } from './planView'

/*
 * Not moving, by cause (LANE-FACE3-NOW, plan page round 3; drawn in plan-idle's full form): the round's open items and the line's
 * task letters that are not moving, put in groups by what holds them, each with where to start (the thread or line to
 * write to) and the ids an action is about. What holds an item is the ledger's (items[].flow.held), a task letter's
 * stall the task read's. Waiting on something that is moving (a release, a verdict) is not stuck and is kept apart.
 */

export type PushRow = { id: string; text: string; sub: string | null }
export type PushGroup = {
  key: string
  title: string
  /** One sentence: what holds every row of the group. */
  cause: string
  /** Where to start: whom the Nudge, Why and Feedback letters go to; null when nobody is named. */
  root: { who: string | null; what: string; /** who as a name, for the page; who stays the address letters go to. */ name?: string }
  rows: PushRow[]
  /** The ids a letter about this group names (items and task letters). */
  about: string[]
  /** Why Nudge would reach nobody, when it would not. */
  nudgeOff: string | null
}
export type NotMoving = { groups: PushGroup[]; waitingNotStuck: PushRow[] }

const bare = (t: string) => t.replace(/^thread:/, '')

export function heldGroups(items: readonly PlanItem[], tasks: readonly HandedTask[], self: string | null, line: string): NotMoving {
  const groups: PushGroup[] = []
  // Task letters the line sent whose taker read them and went quiet past the stall line.
  type Stalled = HandedTask & { stall?: { stalled?: boolean; quiet_minutes?: number } }
  const stalled = (tasks as Stalled[]).filter(t => self != null && bare(t.from) === bare(self) && t.state === 'claimed' && t.stall?.stalled)
  for (const [to, ts] of groupBy(stalled, t => bare(t.to))) {
    const quiet = Math.max(...ts.map(t => t.stall?.quiet_minutes ?? 0))
    groups.push({
      key: `stalled:${to}`, title: `Read by ${to}, then quiet`, cause: `${ts.length} task letter${ts.length > 1 ? 's' : ''} read and not delivered; no sign from ${to} for ${quiet} min`,
      root: { who: to, what: 'ask whether it is still on them' }, rows: ts.map(t => ({ id: t.task_id, text: t.summary, sub: `quiet ${t.stall?.quiet_minutes ?? '–'} min` })),
      about: ts.map(t => t.task_id), nudgeOff: null,
    })
  }
  const open = items.filter(i => i.state !== 'done')
  const heldBy = (h: NonNullable<PlanItem['ledgerFlow']>['held']) => open.filter(i => i.ledgerFlow?.held === h)
  // Waiting on another line the ledger names: one group per line, that line is where to start.
  for (const [seat, is] of groupBy(heldBy('line'), i => i.ledgerFlow!.who ?? '')) {
    groups.push({ key: `line:${seat}`, title: `Waiting on ${seat}`, cause: `the ledger says ${is.length === 1 ? 'this item waits' : `these ${is.length} items wait`} on ${seat}`, root: { who: `roster:${seat}`, what: is[0].blocked ?? is[0].ledgerFlow!.what }, rows: is.map(rowOf), about: is.map(i => `${line}/${i.id}`), nudgeOff: null })
  }
  // Nobody on it: to the line itself.
  const nobody = heldBy('nobody')
  if (nobody.length) groups.push({ key: 'nobody', title: 'Nobody on it', cause: 'no commit, task letter or delivery moved these lately', root: { who: self ? `thread:${bare(self)}` : `roster:${line}`, what: 'pick it up or hand it out' }, rows: nobody.map(rowOf), about: nobody.map(i => `${line}/${i.id}`), nudgeOff: null })
  // Not measurable: no Work key, so no commit can say it moved.
  const blind = heldBy('unmeasured')
  if (blind.length) groups.push({ key: 'blind', title: 'Not measured', cause: 'no Work key: no commit can say these moved', root: { who: self ? `thread:${bare(self)}` : `roster:${line}`, what: 'give each a Work key or say how it is measured' }, rows: blind.map(rowOf), about: blind.map(i => `${line}/${i.id}`), nudgeOff: null })
  return { groups, waitingNotStuck: open.filter(i => i.ledgerFlow?.kind === 'waiting' && i.ledgerFlow.held !== 'line').map(rowOf) }
}

const rowOf = (i: PlanItem): PushRow => ({ id: i.id, text: i.title, sub: i.flow ? `${i.flow.what}${i.flow.ago ? ` · ${i.flow.ago}` : ''}` : i.stateWhy })

function groupBy<T>(xs: readonly T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x])
  return m
}
