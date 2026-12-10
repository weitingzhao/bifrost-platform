import { useState } from 'react'
import { CLASS_BY_ID } from './blockRegistry'
import { KindIcon } from './cards/KindMark'
import type { Scope } from './scope'
import type { PageView } from './scopeWidgets'
import { WidgetView } from './widgets/WidgetView'
import { nameOf } from './widgets/widget'

/*
 * The middle of a page: the widgets of its class in its scope, in the class's order, each placed as it is. The page
 * draws none of them and knows none by name.
 */

/** How many stand before the rest is asked for. */
const FIRST = 12

export function ScopeStage({ scope, view }: { scope: Scope; view: PageView }) {
  const [all, setAll] = useState(false)
  if (!view.widgets.length) {
    const name = CLASS_BY_ID[scope.kind].name
    return <div className="lf-empty"><KindIcon kind={scope.kind} /><b>{view.reading ? 'Reading the system' : view.why ? 'Not read' : `${scope.dom ? nameOf(scope.dom) : 'No domain'} has no ${name} widget yet`}</b><p>{view.reading ? 'It takes a few seconds.' : view.why ?? 'The page looks the same once one is registered.'}</p></div>
  }
  const ws = all ? view.widgets : view.widgets.slice(0, FIRST)
  return (
    <>
      <div className="lf-widgets">{ws.map(w => <WidgetView key={`${w.id}/${w.domain}`} w={w} />)}</div>
      {view.widgets.length > FIRST ? <button type="button" className="lf-rest" onClick={() => setAll(x => !x)}>{all ? 'Show the first ones only' : `Show ${view.widgets.length - FIRST} more`}</button> : null}
      {view.refused.map(r => <p key={r.name} className="lf-refused">{r.name} is not shown: {r.why}.</p>)}
    </>
  )
}
