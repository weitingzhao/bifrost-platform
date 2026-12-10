import { useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { type Change, type HeadProps, PLUGS, type PageMap, type Read, ScopePage, type Theme, ThemeMenu, formsAfter, hostWith, start, startPage, startThemes, taken, useScope } from '../index'
import { SAMPLE } from './harbour'
import { READINGS } from './numbers'
import './sample.css'

/*
 * The harbour's page. All a system hands the engine is here: what it reads, what it keeps for its reader, a bar and two
 * themes. Its domains and widgets are in harbour.ts.
 */

/** Something a page is drawn from, followed as it changes; with a name, kept in this browser. */
function held<T>(first: T, name?: string) {
  let now = first
  const told = new Set<() => void>()
  try { if (name) now = JSON.parse(localStorage.getItem(name) ?? '') as T } catch { /* the first time */ }
  return {
    use: () => useSyncExternalStore(f => { told.add(f); return () => told.delete(f) }, () => now),
    get: () => now,
    set: (x: T) => { now = x; if (name) localStorage.setItem(name, JSON.stringify(x)); for (const f of told) f() },
  }
}

/** The themes, a file each. */
const THEMES = Object.values(import.meta.glob<Theme>('./themes/*.json', { eager: true, import: 'default' }))
const theme = held<string | null>(null, 'harbour-theme')
startThemes(THEMES, { kept: theme.get, keep: t => theme.set(t.id) })

/** What was read: by each reading's name, its answer or why there is none; what calls did to the widgets, and which of them sessions are told of. */
const seen = held<{ at: number | null; changes: Change[]; told: ReadonlySet<string> | null; readings: ReadonlyMap<string, Read> }>({ at: null, changes: [], told: null, readings: new Map() })
async function asking(path: string, more?: RequestInit): Promise<unknown> {
  const r = await fetch(`/api/${path}`, more), body: unknown = await r.json()
  if (!r.ok) throw new Error((body as { error: string }).error)
  return body
}
async function look(): Promise<void> {
  const changes = await asking('changes').catch(() => seen.get().changes) as Change[]
  if (JSON.stringify(changes) !== JSON.stringify(seen.get().changes)) start(hostWith(SAMPLE, formsAfter(changes)))
  const told = await asking('told').then(x => new Set(x as string[]), () => null)
  const wanted = READINGS.filter(r => PLUGS.some(p => p.reading === r.id))
  const got = await Promise.all(wanted.map(r => asking(r.id).then(x => taken(r, x), (e: Error): Read => ({ ok: false, why: e.message }))))
  seen.set({ at: Date.now(), changes, told, readings: new Map(wanted.map((r, i) => [r.id, got[i]!])) })
}
void look()
setInterval(() => void look(), 5_000)

const pages = held<PageMap>({}, 'harbour-pages'), sizes = held<Record<string, Record<string, 'S' | 'M' | 'L' | 'XL'>>>({}, 'harbour-sizes')
const without = <T,>(all: Record<string, T>, key: string): Record<string, T> => { const { [key]: _, ...rest } = all; return rest }

function Head({ open, trust, tools, as, page, text, onRefresh }: HeadProps) {
  return (
    <header className="hb-head">
      <h1><a href="#lobby">The harbour</a>{open ? <span> › {open.name}</span> : null}</h1>{trust}
      <span className="hb-right">{tools}<button type="button" onClick={onRefresh}>Read again</button><a href={as === 'text' ? page : text}>{as === 'text' ? 'Page' : 'Agent view'}</a></span>
      <details><summary>Theme</summary><ThemeMenu /></details>
    </header>
  )
}
startPage({
  useData: () => {
    const { at, readings } = seen.use()
    return { data: { now: Date.now(), readings, readAt: new Map(at ? PLUGS.map(p => [p.id, at]) : []), ...(at ? {} : { plugging: true }) }, readers: null, at, refresh: () => void look() }
  },
  usePages: () => ({ pages: pages.use(), save: (page, change) => pages.set('reset' in change ? without(pages.get(), page) : { ...pages.get(), [page]: change }), note: null }),
  useSizes: page => { const own = sizes.use()[page] ?? {}; return { chosen: id => own[id], choose: (id, size) => sizes.set({ ...sizes.get(), [page]: size === 'default' ? without(own, id) : { ...own, [id]: size } }), note: null } },
  useProposal: () => null,
  usePlugs: () => ({ changes: seen.use().changes, told: { skill: seen.use().told, hook: seen.use().told }, put: async c => {
    try { await asking('changes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c) }) } catch (e) { return (e as Error).message }
    await look()
    return null
  } }),
  Head,
  Undo: ({ message, onAction, onClose }) => <p className="hb-undo" role="status">{message}<button type="button" onClick={onAction}>Undo</button><button type="button" onClick={onClose}>Close</button></p>,
})

function App() { const s = useScope(); return s ? <ScopePage scope={s} /> : <p>There is no such page. <a href="#lobby">The harbour</a></p> }
if (!window.location.hash) window.location.hash = '#lobby'
createRoot(document.getElementById('root')!).render(<App />)
