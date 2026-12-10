import type { Theme } from '../../../sdk/agents/index'
import type { VisualStyle } from '@/lib/shell/useConsoleAppearance'

/** One of the Console's own looks: the whole Console wears it, as its Look menu has it. */
export type Look = Theme & { own: true; style: VisualStyle }
/** Which of bifrost-ui's tokens is which role. A look says only whether it is light or dark, in colour or in grey. */
export const look = (id: string, name: string, mode: Look['mode'], style: VisualStyle): Look => ({
  id, name, mode, style, own: true,
  colours: { ground: 'var(--background)', panel: 'var(--card)', text: 'var(--foreground)', accent: 'var(--primary)', good: 'var(--state-done)', warn: 'var(--state-idle)', bad: 'var(--state-you)' },
  more: { doing: 'var(--state-doing)', waiting: 'var(--state-waiting)', one: 'var(--chart-1)', two: 'var(--chart-2)', three: 'var(--chart-3)' },
})
