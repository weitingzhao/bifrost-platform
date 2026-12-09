import { useEffect, useRef, useState } from 'react'
import { Check, Ellipsis, Group, Pencil, Search } from 'lucide-react'
import { OWN_PREFIX, ownKey } from '@/api/briefPages'
import { UI_BLOCKS } from './blockRegistry'
import { type BriefSpec, isPlanCard, isSummaryWidget, layoutKey, presetArrangement } from './briefSpec'
import type { UserPages } from './useBriefPages'
import { type Arrangement, addGroup, arrangementOf, widgetsOf } from './arrangement'

/*
 * A summary's widgets are the user's to set (BRIEF-SPEC 5f, 5h; Owner 2026-12-08). The tools sit in the page's head,
 * between the title and the clock, as a dashboard's search does:
 *  - a search field adds any registered widget (type, then a click or Enter);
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

/** Closes a popover on a click outside it or Escape. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const out = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) close() }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('pointerdown', out)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', esc) }
  })
  return ref
}

/** editing: the page's editing state (BRIEF-SPEC 5h), shared with the grid. */
export function SummaryTools({ spec, user, editing, setEditing }: { spec: BriefSpec; user: UserPages; editing: boolean; setEditing: (on: boolean) => void }) {
  const key = layoutKey(spec)
  const [find, setFind] = useState('')
  const [finding, setFinding] = useState(false)
  const [menu, setMenu] = useState(false)
  const [title, setTitle] = useState('')
  const findRef = useDismiss(finding, () => setFinding(false))
  const menuRef = useDismiss(menu, () => setMenu(false))
  if (!key) return null
  const kept = user.pages[key]
  const arr = summaryArrangement(spec, user)
  const list = widgetsOf(arr)
  const own = Object.entries(user.pages).filter(([k]) => k.startsWith(OWN_PREFIX))
  const f = find.trim().toLowerCase()
  // A board's widgets read one line's plan: offered on a page that names a line (line=), not on others.
  const can = WIDGETS.filter(b => !list.includes(b.id) && (spec.line || !isPlanCard(b.id)) && (!f || b.name.toLowerCase().includes(f) || b.id.includes(f))).slice(0, 8)
  const add = (id: string) => { saveArrangement(spec, user, { ...arr, order: [...arr.order, id] }); setFind(''); setFinding(false) }
  const create = () => {
    const t = title.trim()
    if (!t) return
    const k = ownKey(t, Object.keys(user.pages))
    user.save(k, { title: t, blocks: [] })
    setTitle(''); setMenu(false)
    window.location.hash = `#brief?page=${k}`
  }
  return (
    <div className="sum-tools" data-testid="summary-tools">
      <div className="sum-find" ref={findRef} {...(finding ? { 'data-open': '' } : {})}>
        <Search aria-hidden="true" />
        <input type="search" placeholder={list.length ? 'Add a widget…' : 'This summary is empty: add a widget…'} value={find} aria-label="Find a widget to add"
          onFocus={() => setFinding(true)} onChange={e => { setFind(e.target.value); setFinding(true) }}
          onKeyDown={e => { if (e.key === 'Enter' && can[0]) add(can[0].id) }} />
        {finding ? (
          <ul className="sum-pop sum-found" role="listbox" aria-label="Widgets to add">
            {can.map(b => <li key={b.id}><button type="button" onClick={() => add(b.id)} title={b.answers}><b>{b.name}</b><span>{b.answers}</span></button></li>)}
            {!can.length ? <li className="sum-none">{f ? 'No widget matches.' : 'Every widget is on it.'}</li> : null}
          </ul>
        ) : null}
      </div>
      <button type="button" className="sum-btn" aria-pressed={editing} onClick={() => setEditing(!editing)} title={editing ? 'Keep this order and stop editing' : 'Edit: drag cards to move them, × to take one off, the corner to size it'}>
        {editing ? <Check aria-hidden="true" /> : <Pencil aria-hidden="true" />}{editing ? 'Done' : 'Edit'}
      </button>
      {editing ? <button type="button" className="sum-btn" onClick={() => saveArrangement(spec, user, addGroup(arr).a)} title="A group: one place, L or XL, that holds widgets you drag into it"><Group aria-hidden="true" />Group</button> : null}
      <div className="sum-more" ref={menuRef}>
        <button type="button" className="sum-btn sum-icon" aria-expanded={menu} aria-label="More: your summaries, a new one, reset" onClick={() => setMenu(m => !m)}><Ellipsis aria-hidden="true" /></button>
        {menu ? (
          <div className="sum-pop sum-menu" role="menu">
            {own.length ? <div className="sum-own"><span>Yours</span>{own.map(([k, p]) => <a key={k} href={`#brief?page=${k}`} aria-current={k === spec.page ? 'page' : undefined} onClick={() => setMenu(false)}>{p.title || k}</a>)}</div> : null}
            <div className="sum-new">
              <input type="text" placeholder="New summary: its name" value={title} maxLength={60} onChange={e => setTitle(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') create() }} aria-label="Name of a new summary" />
              <button type="button" className="sum-btn" disabled={!title.trim()} onClick={create}>Create</button>
            </div>
            {kept ? <button type="button" className="sum-item" onClick={() => { user.save(key, { reset: true }); setMenu(false); if (spec.page) window.location.hash = '#brief' }}>{spec.page ? 'Delete this summary' : 'Back to the default list'}</button> : null}
            {user.note ? <p className="sum-note">{user.note}</p> : null}
          </div>
        ) : null}
        {user.note ? <i className="sum-dot" title={user.note} aria-hidden="true" /> : null}
      </div>
    </div>
  )
}

/** The lobby's own group (BRIEF-SPEC 5f): the user's summaries as tiles, and a tile that makes a new one. */
export function OwnSummaries({ user }: { user: UserPages }) {
  const [title, setTitle] = useState('')
  const own = Object.entries(user.pages).filter(([k]) => k.startsWith(OWN_PREFIX))
  const create = () => {
    const t = title.trim()
    if (!t) return
    const k = ownKey(t, Object.keys(user.pages))
    user.save(k, { title: t, blocks: [] })
    window.location.hash = `#brief?page=${k}`
  }
  return (
    <section className="lobby-group" data-group="yours" aria-labelledby="lobby-yours" data-testid="lobby-yours">
      <h2 className="lobby-group-h" id="lobby-yours" title="Summaries you made from the registered widgets; only you see them">
        Yours<span className="lobby-count">{own.length}</span>
        {user.note ? <span className="lobby-own-note" title={user.note}>kept in this tab only</span> : null}
      </h2>
      <div className="lobby-tiles">
        {own.map(([k, p]) => (
          <a key={k} className="lobby-tile" href={`#brief?page=${k}`} data-testid={`lobby-own-${k}`}>
            <span className="lobby-tile-h"><b>{p.title || k}</b></span>
            <span className="lobby-own-n">{p.blocks.length} widget{p.blocks.length === 1 ? '' : 's'}</span>
            <span className="lobby-own-list">{p.blocks.slice(0, 4).map(widgetName).join(' · ')}{p.blocks.length > 4 ? ' …' : ''}</span>
          </a>
        ))}
        <div className="lobby-tile lobby-new">
          <span className="lobby-tile-h"><b>New summary</b></span>
          <span className="lobby-own-list">Pick any widgets for it, in any order, at any size.</span>
          <span className="lobby-new-row">
            <input type="text" placeholder="Its name" value={title} maxLength={60} onChange={e => setTitle(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') create() }} aria-label="Name of a new summary" />
            <button type="button" className="sum-btn" disabled={!title.trim()} onClick={create}>Create</button>
          </span>
        </div>
      </div>
    </section>
  )
}
