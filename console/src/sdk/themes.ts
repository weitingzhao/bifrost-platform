import { useEffect, useSyncExternalStore } from 'react'
import { type Theme, styleOf, wrongWith } from './theme'

/*
 * The themes there are, and the one that is on. One whose colours fail a check is not loaded, and the menu says why
 * (ThemeMenu.tsx). Which is kept, and what else of its page follows one, is the host's.
 */

export type ThemeHost = {
  /** The id of the one kept for this person; null: none was chosen. */
  kept: () => string | null
  keep: (t: Theme) => void
  /** The id of the one the rest of the host's pages are drawn in; left out, the first. */
  rest?: () => string
  /** What else must follow while a page of the engine's is open; null: it is left. */
  show?: (t: Theme | null) => void
}
type State = { themes: readonly Theme[]; refused: readonly { name: string; why: string }[]; on: Theme | null }
let state: State = { themes: [], refused: [], on: null }, host: ThemeHost | undefined, open = 0
const told = new Set<() => void>()

const paint = () => {
  const t = open || state.on?.own ? state.on : state.themes.find(x => x.id === host?.rest?.()) ?? state.themes[0]
  if (typeof document === 'undefined' || !t) return
  const at = document.getElementById('sdk-theme') ?? document.head.appendChild(Object.assign(document.createElement('style'), { id: 'sdk-theme' }))
  at.textContent = styleOf(t)
}
/** Takes the themes there are, checks each, and puts on the one kept; the first is for who chose none. */
export function startThemes(all: readonly Theme[], h: ThemeHost): void {
  const seen = new Set<string>(), themes: Theme[] = [], refused: State['refused'][number][] = []
  for (const t of all) {
    const why = [...wrongWith(t), ...(seen.has(t.id) ? [`another theme is called ${t.id}`] : [])]
    if (why.length) refused.push({ name: t.name || t.id || 'A theme', why: why.join('; ') })
    else { seen.add(t.id); themes.push(t) }
  }
  const id = h.kept()
  host = h; state = { themes, refused, on: themes.find(t => t.id === id) ?? themes[0] ?? null }
  paint()
  for (const f of told) f()
}
export function chooseTheme(id: string): void {
  const t = state.themes.find(x => x.id === id)
  if (!t) return
  state = { ...state, on: t }
  host?.keep(t); paint()
  if (open) host?.show?.(t)
  for (const f of told) f()
}
/** The host's pages changed their look elsewhere: one of the host's own follows, any other stays on. */
export function followRest(): void {
  const t = state.themes.find(x => x.id === host?.rest?.())
  if (t && state.on?.own) state = { ...state, on: t }
  paint()
  for (const f of told) f()
}
/** A page that wears the theme is open: what the host has besides follows until it is left. */
export function useWearTheme(): void {
  useEffect(() => {
    const turn = (n: 1 | -1, t: Theme | null) => { const was = open; open += n; if ((was === 0) !== (open === 0)) { host?.show?.(t); paint() } }
    turn(1, state.on)
    return () => turn(-1, null)
  }, [])
}
const listen = (f: () => void) => { told.add(f); return () => { told.delete(f) } }, now = () => state
export const useThemes = (): State => useSyncExternalStore(listen, now, now)
