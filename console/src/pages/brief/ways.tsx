import { useState } from 'react'

/*
 * How much of the lobby is summary and how much is widgets. Only the person knows which they came for, so the page offers
 * three and keeps the one chosen, in this browser.
 */

export type Way = 'summary' | 'balanced' | 'widgets'
const WAYS: readonly { id: Way; name: string; title: string; draws: string }[] = [
  { id: 'summary', name: 'Summary', title: 'Summary first: the whole class at a glance', draws: 'M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zM8 15v-4M12 15V8M16 15v-2' },
  { id: 'balanced', name: 'Balanced', title: 'Balanced: a little summary, then the widgets', draws: 'M5 4h14a2 2 0 0 1 2 2v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM5 13h4a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2zM16 13h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2z' },
  { id: 'widgets', name: 'Widgets', title: 'Widgets first: nothing but the widgets', draws: 'M5 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM16 4h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM16 14h3a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2z' },
]

export const WAY_KEY = 'bifrost.lobby.way'
const kept = (): Way => { try { const v = localStorage.getItem(WAY_KEY); return WAYS.find(w => w.id === v)?.id ?? 'summary' } catch { return 'summary' } }

/** The way the page is seen now, and choosing one. A widget alone, opened by its address or from a Summary's tile, is seen
 *  as Widgets until it is left: that is lent, and what is kept does not change. */
export function useWay(alone: boolean): [Way, (w: Way) => void] {
  const [way, setWay] = useState(kept), [lent, setLent] = useState(alone), [was, setWas] = useState(alone)
  if (was !== alone) { setWas(alone); setLent(alone && way === 'summary') }
  const choose = (w: Way) => {
    setWay(w); setLent(false)
    try { localStorage.setItem(WAY_KEY, w) } catch { /* not kept: chosen for this visit */ }
    window.scrollTo?.(0, 0)
  }
  return [alone && lent ? 'widgets' : way, choose]
}

/** The three, one pressed. Each way draws its own, so the pressed one takes the focus back. */
export function WaySwitch({ way, choose }: { way: Way; choose: (w: Way) => void }) {
  return (
    <div className="lf-way" role="group" aria-label="How the page is seen" data-testid="lf-way">
      {WAYS.map(w => <button key={w.id} type="button" data-way={w.id} aria-pressed={w.id === way} aria-label={w.name} title={w.title} onClick={() => { choose(w.id); requestAnimationFrame(() => document.querySelector<HTMLElement>('.lf-way [aria-pressed=true]')?.focus()) }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={w.draws} /></svg><span>{w.name}</span></button>)}
    </div>
  )
}
