import { useEffect, useRef, useState } from 'react'
import { ArrowDownWideNarrow, Check, Ellipsis, Group, Pencil, Search } from 'lucide-react'
import { OWN_PREFIX, ownKey } from '@/api/briefPages'
import { type BandKind, CLASS_BY_ID, CLASS_IDS, UI_BLOCKS } from './blockRegistry'
import { type BriefSpec, isPlanCard, isSummaryWidget, layoutKey, presetArrangement } from './briefSpec'
import { KindIcon } from './cards/KindMark'
import { findIn, matchOf } from './findWidget'
import type { UserPages } from './useBriefPages'
import { type Arrangement, addGroup, arrangementOf, widgetsOf } from './arrangement'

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

/** One widget found. best: the one Enter takes. */
export type Hit = { id: string; name: string; answers: string; kind?: BandKind | undefined; domain?: string; does?: string; best?: boolean }
/** What a page's tools work on: the widgets that can be added, the editing state, the sort, the way back to the default. */
export type ToolsOn = {
  /** The widgets that answer what was typed, class by class: which class and domain each is of, and what choosing it does. */
  find: (words: string) => Hit[]
  add: (id: string) => void
  prompt: string
  /** Why nothing here can be moved or sorted: a widget alone. The search works all the same. */
  still?: string | null
  editing: boolean
  setEditing: (on: boolean) => void
  /** A new group, on a page whose edit strip has no button for it. */
  group?: () => void
  sort?: { by: string; ways: readonly { id: string; name: string }[]; choose: (id: string) => void }
  /** Back to the default, when there is something to take back. */
  reset: { word: string; run: () => void } | null
  user: UserPages
  /** The page of the user's own that is open. */
  own?: string | null
}

/** The tools of any page a person arranges: Add, Edit, Sort and more, in the page's bar. */
export function PageTools({ on }: { on: ToolsOn }) {
  const { user } = on
  const [find, setFind] = useState('')
  const [finding, setFinding] = useState(false)
  const [menu, setMenu] = useState(false)
  const [sorting, setSorting] = useState(false)
  const [title, setTitle] = useState('')
  const findRef = useDismiss(finding, () => setFinding(false))
  const menuRef = useDismiss(menu, () => setMenu(false))
  const sortRef = useDismiss(sorting, () => setSorting(false))
  const own = Object.entries(user.pages).filter(([k]) => k.startsWith(OWN_PREFIX))
  const can = finding ? on.find(find.trim()) : []
  const [at, setAt] = useState<number | null>(null)
  const best = Math.max(0, can.findIndex(b => b.best)), sel = Math.min(at ?? best, can.length - 1)
  const field = useRef<HTMLInputElement>(null)
  const shut = () => { setFind(''); setFinding(false); setAt(null); field.current?.blur() }
  const add = (id: string) => { on.add(id); shut() }
  useEffect(() => {
    const open = (e: KeyboardEvent) => { if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]')) { e.preventDefault(); field.current?.focus() } }
    document.addEventListener('keydown', open)
    return () => document.removeEventListener('keydown', open)
  }, [])
  const listRef = useRef<HTMLUListElement>(null)
  useEffect(() => { listRef.current?.querySelector('[data-sel]')?.scrollIntoView?.({ block: 'nearest' }) }, [sel, find])
  const create = () => {
    const t = title.trim()
    if (!t) return
    const k = ownKey(t, Object.keys(user.pages))
    user.save(k, { title: t, blocks: [] })
    setTitle(''); setMenu(false)
    window.location.hash = `#brief?page=${k}`
  }
  const ways = (close: () => void) => on.sort?.ways.map(w => <button key={w.id} type="button" className="sum-item" role="menuitemradio" aria-checked={w.id === on.sort!.by} onClick={() => { on.sort!.choose(w.id); close() }}>{w.name}</button>)
  return (
    <div className="sum-tools" data-testid="summary-tools">
      <div className="sum-find" ref={findRef} {...(finding ? { 'data-open': '' } : {})} onClick={e => { if (!(e.target as Element).closest('.sum-found')) field.current?.focus() }}>
        <Search aria-hidden="true" />
        <input ref={field} type="search" placeholder={on.prompt} value={find} role="combobox" aria-expanded={finding} aria-controls="sum-found" aria-label="Find a widget, by its name or a question"
          title="Find a widget, by its name or a question (press /)"
          onFocus={() => setFinding(true)} onChange={e => { setFind(e.target.value); setAt(null); setFinding(true) }}
          onKeyDown={e => {
            const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
            if (by && can.length) { e.preventDefault(); setAt((sel + by + can.length) % can.length) }
            else if (e.key === 'Enter' && !e.nativeEvent.isComposing && can[sel]) add(can[sel].id)
            else if (e.key === 'Escape') shut()
          }} />
        {finding ? (
          <ul className="sum-pop sum-found" id="sum-found" role="listbox" aria-label="Widgets found" ref={listRef}>
            {can.flatMap((b, i) => [
              b.kind && b.kind !== can[i - 1]?.kind ? <li key={b.kind} role="presentation" className="sum-kind"><KindIcon kind={b.kind} />{CLASS_BY_ID[b.kind].name}</li> : null,
              <li key={b.id} role="option" aria-selected={i === sel} {...(i === sel ? { 'data-sel': '' } : {})}><button type="button" tabIndex={-1} onClick={() => add(b.id)} title={b.answers}><b>{b.name}</b>{b.domain ? <em>{b.domain}</em> : null}{b.does ? <i>{b.does}</i> : null}<span>{b.answers}</span></button></li>,
            ])}
            {!can.length ? <li className="sum-none">{find.trim() ? 'No widget answers that.' : 'Everything is on the page already.'}</li> : null}
          </ul>
        ) : null}
      </div>
      <button type="button" className="sum-btn" aria-pressed={on.editing} disabled={on.still != null} onClick={() => on.setEditing(!on.editing)} title={on.still ?? (on.editing ? 'Keep this order and stop editing' : 'Edit: drag cards to move them, × to take one off, the corner to size it')}>
        {on.editing ? <Check aria-hidden="true" /> : <Pencil aria-hidden="true" />}{on.editing ? 'Done' : 'Edit'}
      </button>
      {on.editing && on.group ? <button type="button" className="sum-btn" onClick={on.group} title="A group: one place, L or XL, that holds widgets you drag into it"><Group aria-hidden="true" />Group</button> : null}
      <div className="sum-more" ref={sortRef}>
        <button type="button" className="sum-btn" disabled={!on.sort || on.still != null} aria-expanded={sorting} onClick={() => setSorting(x => !x)} title={on.still ?? (on.sort ? 'Sort this page' : 'Sort: only a page of one class is sorted')} data-testid="sum-sort"><ArrowDownWideNarrow aria-hidden="true" />Sort</button>
        {sorting && on.sort ? <div className="sum-pop sum-menu sum-sort" role="menu">{ways(() => setSorting(false))}</div> : null}
      </div>
      <div className="sum-more" ref={menuRef}>
        <button type="button" className="sum-btn sum-icon" aria-expanded={menu} aria-label="More: your summaries, a new one, reset" onClick={() => setMenu(m => !m)}><Ellipsis aria-hidden="true" /></button>
        {menu ? (
          <div className="sum-pop sum-menu" role="menu">
            {/* A narrow bar holds this button alone: the others are in here. */}
            <div className="sum-narrow">
              <button type="button" className="sum-item" disabled={on.still != null} onClick={() => { on.setEditing(!on.editing); setMenu(false) }}>{on.editing ? 'Done editing' : 'Edit'}</button>
              {on.editing && on.group ? <button type="button" className="sum-item" onClick={() => { on.group!(); setMenu(false) }}>New group</button> : null}
              {on.sort && !on.still ? <><span>Sort</span>{ways(() => setMenu(false))}</> : null}
            </div>
            {own.length ? <div className="sum-own"><span>Yours</span>{own.map(([k, p]) => <a key={k} href={`#brief?page=${k}`} aria-current={k === on.own ? 'page' : undefined} onClick={() => setMenu(false)}>{p.title || k}</a>)}</div> : null}
            <div className="sum-new">
              <input type="text" placeholder="New summary: its name" value={title} maxLength={60} onChange={e => setTitle(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') create() }} aria-label="Name of a new summary" />
              <button type="button" className="sum-btn" disabled={!title.trim()} onClick={create}>Create</button>
            </div>
            {on.reset ? <button type="button" className="sum-item" onClick={() => { on.reset!.run(); setMenu(false) }}>{on.reset.word}</button> : null}
            {user.note ? <p className="sum-note">{user.note}</p> : null}
          </div>
        ) : null}
        {user.note ? <i className="sum-dot" title={user.note} aria-hidden="true" /> : null}
      </div>
    </div>
  )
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
      user, own: spec.page ?? null,
    }} />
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
