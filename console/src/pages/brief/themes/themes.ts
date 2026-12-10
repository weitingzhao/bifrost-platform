import { chooseConsoleLook, wearConsoleLook } from '@/lib/shell/useConsoleAppearance'
import { HOST } from '../../../sdk/host'
import type { Theme } from '../../../sdk/theme'
import { followRest, startThemes } from '../../../sdk/themes'
import type { Look } from './tokens'
import './wear.css'

/*
 * The Lobby's themes: every <name>.theme.ts of this folder, by its file's name. The Console's four looks are worn by the
 * whole Console; any other by the Lobby's pages alone, for as long as one of them is open.
 */

const KEY = `${HOST.id}.theme`
const isLook = (t: Theme): t is Look => !!t.own && 'style' in t
const kept = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
/** The look the Console wears now. */
const worn = () => { const { opsTheme, opsStyle } = typeof document === 'undefined' ? ({} as DOMStringMap) : document.documentElement.dataset; return `${opsTheme ?? 'dark'}${opsStyle === 'grayscale' ? '-grey' : ''}` }

export const THEMES = Object.entries(import.meta.glob<{ default: Theme }>('./*.theme.ts', { eager: true })).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, m]) => m.default)
startThemes(THEMES, {
  kept: () => kept(KEY) ?? worn(),
  rest: worn,
  keep: t => {
    try { if (isLook(t)) localStorage.removeItem(KEY); else localStorage.setItem(KEY, t.id) } catch { /* not kept: chosen for this visit */ }
    if (isLook(t)) chooseConsoleLook(t.mode, t.style)
  },
  show: t => {
    const root = document.documentElement
    if (!t || isLook(t)) { delete root.dataset.theme; wearConsoleLook() } else { root.dataset.theme = t.id; wearConsoleLook(t.mode) }
  },
})
if (typeof MutationObserver !== 'undefined') new MutationObserver(followRest).observe(document.documentElement, { attributes: true, attributeFilter: ['data-ops-theme', 'data-ops-style'] })
