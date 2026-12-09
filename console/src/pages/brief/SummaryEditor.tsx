import { useMemo, useState } from 'react'
import { OWN_PREFIX, ownKey } from '@/api/briefPages'
import { UI_BLOCKS } from './blockRegistry'
import { type BriefSpec, defaultLayout, isPlanCard, isSummaryWidget, layoutKey } from './briefSpec'
import type { UserPages } from './useBriefPages'

/*
 * A summary's widgets are the user's to set (BRIEF-SPEC 5f, Owner 2026-12-08): add any registered widget, take one off,
 * move it, go back to the summary's own list, or make a new summary of one's own. One panel under the head, closed until
 * asked for; every change is kept at once (useBriefPages).
 */

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const WIDGETS = UI_BLOCKS.filter(b => isSummaryWidget(b.id))
const nameOf = (id: string) => NAME.get(id) ?? id

export function SummaryEditor({ spec, user }: { spec: BriefSpec; user: UserPages }) {
  const key = layoutKey(spec)
  const [open, setOpen] = useState(false)
  const [find, setFind] = useState('')
  const [title, setTitle] = useState('')
  const kept = key ? user.pages[key] : undefined
  const list = useMemo(() => (kept ? kept.blocks : defaultLayout(spec)).filter(isSummaryWidget), [kept, spec])
  const own = Object.entries(user.pages).filter(([k]) => k.startsWith(OWN_PREFIX))
  if (!key) return null
  const save = (blocks: string[]) => user.save(key, { ...(spec.page ? { title: kept?.title ?? spec.pageTitle ?? '' } : {}), blocks })
  const move = (i: number, by: number) => { const b = [...list]; const [x] = b.splice(i, 1); b.splice(i + by, 0, x!); save(b) }
  const f = find.trim().toLowerCase()
  // A board's widgets read one line's plan: offered on a page that names a line (line=), not on others.
  const can = WIDGETS.filter(b => !list.includes(b.id) && (spec.line || !isPlanCard(b.id)) && (!f || b.name.toLowerCase().includes(f) || b.id.includes(f))).slice(0, 12)
  const create = () => {
    const t = title.trim()
    if (!t) return
    const k = ownKey(t, Object.keys(user.pages))
    user.save(k, { title: t, blocks: [] })
    setTitle('')
    window.location.hash = `#brief?page=${k}`
  }
  return (
    <section className="brief-edit" data-testid="summary-editor" {...(open ? { 'data-open': '' } : {})}>
      <div className="brief-edit-bar">
        <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'Done' : 'Customize'}</button>
        {own.length ? <span className="brief-edit-own">Yours: {own.map(([k, p]) => <a key={k} href={`#brief?page=${k}`} aria-current={k === spec.page ? 'page' : undefined}>{p.title || k}</a>)}</span> : null}
        {user.note ? <span className="brief-edit-note" title={user.note}>{user.note}</span> : null}
      </div>
      {open ? (
        <div className="brief-edit-body">
          <ol className="brief-edit-list" aria-label="Widgets on this summary">
            {list.map((id, i) => (
              <li key={id}>
                <span>{nameOf(id)}</span>
                <button type="button" aria-label={`Move ${nameOf(id)} earlier`} disabled={i === 0} onClick={() => move(i, -1)}>‹</button>
                <button type="button" aria-label={`Move ${nameOf(id)} later`} disabled={i === list.length - 1} onClick={() => move(i, 1)}>›</button>
                <button type="button" aria-label={`Take ${nameOf(id)} off`} onClick={() => save(list.filter(x => x !== id))}>×</button>
              </li>
            ))}
            {!list.length ? <li className="brief-edit-empty">No widget yet: add one below.</li> : null}
          </ol>
          <div className="brief-edit-add">
            <input type="search" placeholder="Add a widget: search by name" value={find} onChange={e => setFind(e.target.value)} aria-label="Find a widget to add" />
            <ul>
              {can.map(b => <li key={b.id}><button type="button" onClick={() => { save([...list, b.id]); setFind('') }} title={b.answers}>+ {b.name}</button></li>)}
              {!can.length ? <li className="brief-edit-empty">{f ? 'No widget matches.' : 'Every widget is on it.'}</li> : null}
            </ul>
          </div>
          <div className="brief-edit-foot">
            {kept ? <button type="button" onClick={() => { user.save(key, { reset: true }); if (spec.page) window.location.hash = '#brief' }}>{spec.page ? 'Delete this summary' : 'Back to the default list'}</button> : null}
            <span className="brief-edit-new">
              <input type="text" placeholder="New summary: its name" value={title} maxLength={60} onChange={e => setTitle(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') create() }} aria-label="Name of a new summary" />
              <button type="button" disabled={!title.trim()} onClick={create}>Create</button>
            </span>
          </div>
        </div>
      ) : null}
    </section>
  )
}
