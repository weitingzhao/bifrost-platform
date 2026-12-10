import { HOST, type Plug } from './host'
import type { Data, Widget } from './widget'

/*
 * How far a widget can be trusted: four questions, a quarter each, asked by the frame and never answered by the widget.
 * What nobody has asked yet is not a yes, and one that is found wrong has no trust at all and leaves its class's number.
 * A page's is the mean of the widgets in view. While the frame's own sums do not agree, a page has none.
 */

export type Answer = { q: string; yes: boolean | null; say: string }
export type Trust = { answers: Answer[]; score: number; wrong: boolean }

/** How old a widget's reading may be, where its form does not say (fresh_min). */
export const FRESH_MIN = 30
const agoMin = (ms: number) => `${Math.max(1, Math.round(ms / 60_000))} min ago`
export function trustOf(w: Widget, b: Pick<Plug, 'id' | 'goal' | 'goal_by' | 'fresh_min'>, d: Pick<Data, 'now' | 'readAt' | 'agrees'>, goesBad: Readonly<Record<string, boolean>> = HOST.goesBad ?? {}): Trust {
  const at = d.readAt?.get(b.id), bad = goesBad[b.id], same = d.agrees?.get(b.id), by = w.goal ? w.goal.by : b.goal ? b.goal_by : undefined
  const lately: Answer = w.dark ? { q: 'Read lately', yes: false, say: 'Not read' } : w.unread?.length ? { q: 'Read lately', yes: false, say: 'Not all of it' } : at == null ? { q: 'Read lately', yes: null, say: 'Not checked' } : { q: 'Read lately', yes: d.now - at <= (b.fresh_min ?? FRESH_MIN) * 60_000, say: agoMin(d.now - at) }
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
