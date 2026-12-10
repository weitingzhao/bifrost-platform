import type { RegisteredBlock } from './blockRegistry'
import type { Agreement } from './check/checks'
import type { Widget } from './widgets/widget'
import CHECKS from './widget-checks.json'

/*
 * How far a widget can be trusted: four questions, a quarter each, asked by the frame and never answered by the widget.
 * What nobody has asked yet is not a yes, and one that is found wrong has no trust at all and leaves its class's number.
 * A page's is the mean of the widgets in view. While the frame's own sums do not agree, a page has none.
 */

export type Answer = { q: string; yes: boolean | null; say: string }
export type Trust = { answers: Answer[]; score: number; wrong: boolean }

/** How old a widget's reading may be, where its registry entry does not say (fresh_min). */
export const FRESH_MIN = 30
/** Whether a block's widget changes, and for the worse, when its reading does (widgetSpoiled.test.ts); absent: not checked. */
export const GOES_BAD: Readonly<Record<string, boolean>> = CHECKS.can_go_bad

const agoMin = (ms: number) => `${Math.max(1, Math.round(ms / 60_000))} min ago`
export function trustOf(w: Widget, b: Pick<RegisteredBlock, 'id' | 'summary' | 'fresh_min'>, d: { now: number; readAt?: ReadonlyMap<string, number>; agrees?: ReadonlyMap<string, Agreement> }, goesBad: Readonly<Record<string, boolean>> = GOES_BAD): Trust {
  const at = d.readAt?.get(b.id), bad = goesBad[b.id], same = d.agrees?.get(b.id), by = b.summary?.goal ? b.summary.goal_by : undefined
  const lately: Answer = w.dark ? { q: 'Read lately', yes: false, say: 'Not read' } : at == null ? { q: 'Read lately', yes: null, say: 'Not checked' } : { q: 'Read lately', yes: d.now - at <= (b.fresh_min ?? FRESH_MIN) * 60_000, say: agoMin(d.now - at) }
  const answers: Answer[] = [
    lately,
    { q: 'Can go bad', yes: bad ?? null, say: bad == null ? 'Not checked' : bad ? 'Yes' : 'No' },
    { q: 'Agrees with its source', yes: same?.yes ?? null, say: same == null ? 'Not checked' : `${same.yes || !same.say ? '' : `${same.say}, `}${agoMin(d.now - same.at)}` },
    { q: 'Measures what it says', yes: by ? true : null, say: by ? 'Yes' : 'Not checked' },
  ]
  const wrong = bad === false || same?.yes === false
  return { answers, wrong, score: wrong ? 0 : answers.filter(a => a.yes).length * 25 }
}
/** A widget with its trust; a wrong one is shown and counts nowhere. */
export function trusted(w: Widget, t: Trust): Widget {
  return t.wrong ? { ...w, trust: t, count: null, met: undefined, share: undefined } as Widget : { ...w, trust: t }
}
