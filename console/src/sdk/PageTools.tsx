import { useContext, useEffect, useRef, useState } from 'react'
import { ArrowDownWideNarrow, Check, Ellipsis, Group, Pencil, Search } from 'lucide-react'
import { BarMore } from './barMore'
import { type BandKind, CLASS_BY_ID } from './classes'
import { KindIcon } from './KindMark'
import type { UserPages } from './page'
import { useDismiss } from './useDismiss'
import './tools.css'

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
  /** The pages that are of no class, for the domain chosen. */
  boards?: readonly { name: string; href: string }[]
}

/** The tools of any page a person arranges: a search, Edit, Sort and more, in the page's bar. A button a narrow bar has no
 *  room for is in the last one's menu. */
export function PageTools({ on }: { on: ToolsOn }) {
  const { user } = on, more = useContext(BarMore)
  const [find, setFind] = useState('')
  const [finding, setFinding] = useState(false)
  const [menu, setMenu] = useState(false)
  const [sorting, setSorting] = useState(false)
  const findRef = useDismiss(finding, () => setFinding(false))
  const menuRef = useDismiss(menu, () => setMenu(false))
  const sortRef = useDismiss(sorting, () => setSorting(false))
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
        <button type="button" className="sum-btn sum-icon" aria-expanded={menu} aria-label="More: the Board, reset" onClick={() => setMenu(m => !m)}><Ellipsis aria-hidden="true" /></button>
        {menu ? (
          <div className="sum-pop sum-menu" role="menu">
            {/* A narrow bar holds this button alone: the others are in here. */}
            <button type="button" className="sum-item tb-under" data-under="600" onClick={() => { setMenu(false); setFinding(true); field.current?.focus() }}>Find a widget</button>
            <div className="sum-narrow">
              <button type="button" className="sum-item" disabled={on.still != null} onClick={() => { on.setEditing(!on.editing); setMenu(false) }}>{on.editing ? 'Stop editing' : 'Edit'}</button>
              {on.editing && on.group ? <button type="button" className="sum-item" onClick={() => { on.group!(); setMenu(false) }}>New group</button> : null}
              {on.sort && !on.still ? <><span>Sort</span>{ways(() => setMenu(false))}</> : null}
            </div>
            {on.boards?.map(b => <a key={b.name} className="sum-item" href={b.href} onClick={() => setMenu(false)}>{b.name}</a>)}
            {!on.boards?.length && !on.reset ? <p className="sum-note sum-wide">Nothing more here.</p> : null}
            {more}
            {on.reset ? <button type="button" className="sum-item" onClick={() => { on.reset!.run(); setMenu(false) }}>{on.reset.word}</button> : null}
            {user.note ? <p className="sum-note">{user.note}</p> : null}
          </div>
        ) : null}
        {user.note ? <i className="sum-dot" title={user.note} aria-hidden="true" /> : null}
      </div>
    </div>
  )
}
