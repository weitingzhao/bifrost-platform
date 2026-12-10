import { type PointerEvent as Pressed, type ReactNode, useEffect, useRef, useState } from 'react'
import type { Target } from './arrangement'
import { useArrange } from './drag'
import type { CardSizes } from './page'
import { SizePick } from './SizePick'
import { KindIcon } from './KindMark'
import { CLASS_BY_ID } from './classes'
import { type Scope, scopeAddress } from './scope'
import type { Laid } from './scopeArrange'
import type { PageView } from './scopeWidgets'
import { TrustMark } from './TrustMark'
import { type Says, WidgetView } from './WidgetView'
import { type Widget, nameOf, redFirst, sizeOf } from './widget'
import type { Way } from './ways'

/*
 * The middle of a page: its widgets where the page's arrangement puts them. The page draws none of them and knows none by
 * name: it gives each a width and how much it may say, and sets the Trust mark, which is the page's, at its corner.
 */

/** How many stand before the rest is asked for. */
const FIRST = 12

/** What a person can do to a page while editing it. */
export type Editing = {
  move: (id: string, t: Target) => void
  remove: (id: string) => void
  setGroup: (key: string, change: { title?: string; size?: 'L' | 'XL' }) => void
  add: (id: string) => void
  group: () => void
  /** The widgets taken off, to put back. */
  off: { id: string; name: string }[]
  undo: (() => void) | null
  reset: (() => void) | null
  done: () => void
}

function EditStrip({ on }: { on: Editing }) {
  return (
    <div className="lf-edit" data-testid="lf-edit">
      <p><b>Drag a widget to move it</b><span>{on.off.length ? <>Taken off: {on.off.map(w => <button key={w.id} type="button" className="lf-back" onClick={() => on.add(w.id)}>+ {w.name}</button>)}</> : 'Kept as you go.'}</span></p>
      <button type="button" onClick={on.group}>New group</button>
      <button type="button" disabled={!on.undo} onClick={() => on.undo?.()}>Undo</button>
      <button type="button" disabled={!on.reset} onClick={() => on.reset?.()}>Reset</button>
      <button type="button" className="lf-yes" onClick={on.done}>Done</button>
    </div>
  )
}

/** The widgets at their places: a row is twelve wide, and a widget takes its size's share of it. */
function Grid({ laid, widgets, sizes, editing, most, spot, lone, way, from }: { way: Way; /** Where one opened is left to. */ from: Scope; lone: boolean; laid: Laid; widgets: ReadonlyMap<string, Widget>; sizes: CardSizes; editing: Editing | null; most: number; spot: string | null }) {
  const grid = useRef<HTMLDivElement>(null)
  const { drop, start } = useArrange(editing ? { movable: () => true, move: editing.move, remove: editing.remove, setGroup: editing.setGroup } : undefined, grid)
  const { order, groups } = laid.a
  const marks = (id: string) => ({
    ...(editing ? { 'data-movable': '', onPointerDown: (e: Pressed<HTMLDivElement>) => start(e, id) } : {}),
    ...(drop && 'to' in drop && drop.to === id ? { 'data-drop': drop.after ? 'after' : 'before', 'data-axis': drop.axis } : {}),
  })
  const cell = (id: string) => {
    const w = widgets.get(id)
    if (!w) return null
    const size = way === 'summary' ? 'tile' : lone ? 'XL' : sizes.chosen(id) ?? sizeOf(w), says: Says = lone ? 'whole' : size === 'tile' || size === 'S' ? 'glance' : 'card'
    return (
      <div key={id} className="cards-cell lf-cell" data-id={id} data-family={size} {...(lone ? { 'data-lone': '' } : {})} {...(id === spot ? { 'data-spot': '' } : {})} {...marks(id)}>
        {/* While the page is edited a widget is only moved. */}
        <div className="lf-in" inert={!!editing}><WidgetView w={w} says={says} home={w.domain === from.dom} to={size === 'tile' ? scopeAddress({ ...from, only: [id] }) : undefined} /></div>
        {w.trust ? <TrustMark trust={w.trust} name={w.name} /> : null}
        {lone || size === 'tile' ? null : <SizePick id={id} name={w.name} fallback={sizeOf(w)} sizes={sizes} />}
        {editing ? <button type="button" className="card-remove" aria-label={`Take ${w.name} off this page`} title="Take it off this page" onClick={() => editing.remove(id)}>×</button> : null}
      </div>
    )
  }
  const group = (key: string) => {
    const g = groups[key]!, own = g.blocks.filter(b => widgets.has(b))
    if (!own.length && !editing) return null
    return (
      <div key={key} className="cards-cell lf-cell cards-group" data-group="" data-family={g.size} data-id={key} {...marks(key)} {...(drop && 'into' in drop && drop.into === key ? { 'data-into': '' } : {})}>
        <section className="cards-group-box" aria-label={g.title || 'Group'}>
          <header className="cards-group-h">
            {editing
              ? <input className="cards-group-title" defaultValue={g.title ?? ''} placeholder="Group" maxLength={60} aria-label="Name of this group" onBlur={e => { if (e.target.value.trim() !== (g.title ?? '')) editing.setGroup(key, { title: e.target.value.trim() }) }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
              : <span className="cards-group-name">{g.title || 'Group'}</span>}
            {editing ? (
              <span className="cards-group-tools">
                <span className="card-size" role="group" aria-label="Size of this group">{(['L', 'XL'] as const).map(z => <button key={z} type="button" aria-pressed={g.size === z} onClick={() => editing.setGroup(key, { size: z })}>{z}</button>)}</span>
                <button type="button" className="cards-group-off" onClick={() => editing.remove(key)} title="Ungroup: its widgets stay where it stood">Ungroup</button>
              </span>
            ) : null}
          </header>
          <div className="lf-widgets cards-inner" data-within={g.size}>{own.map(cell)}{own.length ? null : <p className="cards-group-empty">Drag widgets here</p>}</div>
        </section>
      </div>
    )
  }
  // What is in the red stands first, then what is short; the order kept is not changed, and while it is edited it is what shows.
  const kept = order.filter(id => id in groups || widgets.has(id)), there = way === 'summary' || editing ? kept : redFirst(kept, id => (groups[id]?.blocks ?? [id]).map(b => widgets.get(b)))
  return <div ref={grid} className="lf-widgets" {...(editing ? { 'data-editing': '' } : {})}>{there.slice(0, editing ? undefined : most).map(id => (id in groups ? group(id) : cell(id)))}</div>
}

export function ScopeStage({ way, scope, from = scope, view, laid, widgets, sizes, editing, spot = null, lone = false, bar }: {
  way: Way
  scope: Scope
  /** The page this is a section of. */
  from?: Scope
  view: PageView
  laid: Laid
  /** Every widget the page may show, by its id: its own, and the ones a person put on it. */
  widgets: ReadonlyMap<string, Widget>
  sizes: CardSizes
  editing: Editing | null
  /** A widget just found: it is brought into view and marked. */
  spot?: { id: string; n: number } | null
  /** One widget picked to be shown alone: it takes the whole width, whatever size it is kept at. */
  lone?: boolean
  /** What stands over the widgets: an agent's proposal. */
  bar?: ReactNode
}) {
  const [all, setAll] = useState(false)
  const there = spot != null && widgets.has(spot.id)
  useEffect(() => {
    if (!there || !spot) return
    if (laid.a.order.indexOf(spot.id) >= FIRST) setAll(true)
    const t = window.setTimeout(() => document.querySelector(`.lf-cell[data-id="${CSS.escape(spot.id)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 80)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each time one is found, when it is there
  }, [spot?.n, there])
  const { order, groups } = laid.a, n = order.filter(id => groups[id]?.blocks.length || widgets.has(id)).length
  const strip = <>{bar}{editing ? <EditStrip on={editing} /> : null}</>
  if (!n && !Object.keys(groups).length) {
    const name = CLASS_BY_ID[scope.kind].name, off = view.widgets.length > 0
    if (scope.own) return <>{strip}<div className="lf-empty"><b>{view.what}</b><p>{view.say}</p></div></>
    return <>{strip}<div className="lf-empty"><KindIcon kind={scope.kind} /><b>{view.reading ? 'Reading the system' : view.why ? 'Not read' : off ? 'Every widget is taken off' : `${scope.dom ? nameOf(scope.dom) : 'No domain'} has no ${name} widget yet`}</b><p>{view.reading ? 'It takes a few seconds.' : view.why ?? (off ? 'Find puts one back.' : 'The page looks the same once one is registered.')}</p></div></>
  }
  return (
    <>
      {strip}
      <Grid laid={laid} widgets={widgets} sizes={sizes} editing={editing} lone={lone} way={way} from={from} most={all ? n : FIRST} spot={there ? spot!.id : null} />
      {n > FIRST && !editing ? <button type="button" className="lf-rest" onClick={() => setAll(x => !x)}>{all ? 'Show the first ones only' : `Show ${n - FIRST} more`}</button> : null}
      {view.refused.map(r => <p key={r.name} className="lf-refused">{r.name} is not shown: {r.why}.</p>)}
    </>
  )
}
