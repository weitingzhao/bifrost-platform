import { CLASS_IDS, UI_BLOCKS } from './blockRegistry'
import { type BriefSpec, isPlanCard, isSummaryWidget, layoutKey, presetArrangement } from './briefSpec'
import { PageTools } from '../../sdk/PageTools'
import { findIn, matchOf } from '../../sdk/findWidget'
import type { UserPages } from './useBriefPages'
import { type Arrangement, addGroup, arrangementOf, widgetsOf } from '../../sdk/arrangement'

/*
 * A summary's widgets are the user's to set (BRIEF-SPEC 5f, 5h; Owner 2026-12-08). The tools sit in the page's head,
 * between the title and the clock, as a dashboard's search does:
 *  - a search field finds any registered widget by its name or by a question (type, then a click or Enter; / opens it);
 *  - Edit puts the page in its editing state: cards are dragged to move them, × takes one off, the corner sets a size;
 *  - ⋯ holds the rest: the user's own summaries, a new one, back to the default list (or delete a summary of one's own).
 * Every change is kept at once (useBriefPages).
 */

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const WIDGETS = UI_BLOCKS.filter(b => isSummaryWidget(b.id))
export const widgetName = (id: string) => NAME.get(id) ?? id

/** The summary's arrangement as the user keeps it, else its default list with no group (BRIEF-SPEC 5f, 5i). */
export const summaryArrangement = (spec: BriefSpec, user: UserPages): Arrangement => {
  const key = layoutKey(spec)
  const kept = key ? user.pages[key] : undefined
  return kept ? arrangementOf(kept, []) : presetArrangement(spec)
}

/** Every widget on the summary, a group's where the group stands. */
export const summaryList = (spec: BriefSpec, user: UserPages): string[] => widgetsOf(summaryArrangement(spec, user))

/** Keep a new arrangement for the summary: a page of the user's own keeps its title with it. */
export function saveArrangement(spec: BriefSpec, user: UserPages, a: Arrangement) {
  const key = layoutKey(spec)
  if (!key) return
  user.save(key, { ...(spec.page ? { title: user.pages[key]?.title ?? spec.pageTitle ?? '' } : {}), blocks: a.order, groups: a.groups })
}

/** The tools of a summary that lists its own blocks: editing is the page's editing state (BRIEF-SPEC 5h), shared with the grid. */
export function SummaryTools({ spec, user, editing, setEditing }: { spec: BriefSpec; user: UserPages; editing: boolean; setEditing: (on: boolean) => void }) {
  const key = layoutKey(spec)
  if (!key) return null
  const kept = user.pages[key]
  const arr = summaryArrangement(spec, user)
  const list = widgetsOf(arr)
  return (
    <PageTools on={{
      // A board's widgets read one line's plan: offered on a page that names a line (line=), not on others.
      find: f => {
        const hits = findIn(WIDGETS.filter(b => !list.includes(b.id) && (spec.line || !isPlanCard(b.id))), f, CLASS_IDS), top = Math.max(...hits.map(b => matchOf(b, f)))
        return hits.map(b => ({ id: b.id, name: b.name, answers: b.answers, kind: b.class, best: matchOf(b, f) === top }))
      },
      add: id => saveArrangement(spec, user, { ...arr, order: [...arr.order, id] }),
      prompt: 'Find a widget',
      editing, setEditing, group: () => saveArrangement(spec, user, addGroup(arr).a),
      reset: kept ? { word: spec.page ? 'Delete this summary' : 'Back to the default list', run: () => { user.save(key, { reset: true }); if (spec.page) window.location.hash = '#brief' } } : null,
      user,
    }} />
  )
}
