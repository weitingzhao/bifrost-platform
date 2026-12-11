import type { Theme } from 'bifrost-sdk/agents'
import type { VisualStyle } from '@/lib/shell/useConsoleAppearance'

/** One of the Console's own looks: the whole Console wears it, as its Look menu has it. */
export type Look = Theme & { own: true; style: VisualStyle }
/** Which of bifrost-ui's tokens is which role. A look says only whether it is light or dark, in colour or in grey. */
export const look = (id: string, name: string, mode: Look['mode'], style: VisualStyle): Look => ({
  id, name, mode, style, own: true,
  colours: { ground: 'var(--background)', panel: 'var(--card)', text: 'var(--foreground)', accent: 'var(--primary)', good: 'var(--state-done)', warn: 'var(--state-idle)', bad: 'var(--state-you)' },
  more: { doing: 'var(--state-doing)', waiting: 'var(--state-waiting)', one: 'var(--chart-1)', two: 'var(--chart-2)', three: 'var(--chart-3)' },
})

/** A theme's colours said as CSS custom properties, one a line (--ground: #05080f;): each is a token the theme
 *  defines, as code-health counts it, and every role a look has must be said, and no other. */
export function coloursOf(css: string): Theme['colours'] {
  const said = Object.fromEntries([...css.matchAll(/^\s*--([a-z]+)\s*:\s*([^;\n]+?)\s*;?\s*$/gm)].map(m => [m[1]!, m[2]!]))
  const roles = Object.keys(look('', '', 'dark', 'gradient').colours), odd = Object.keys(said).filter(k => !roles.includes(k)), short = roles.filter(r => !said[r])
  if (odd.length || short.length) throw new Error(`a theme's colours: ${[...short.map(r => `--${r} not said`), ...odd.map(k => `--${k} is no role`)].join(', ')}`)
  return said as Theme['colours']
}
