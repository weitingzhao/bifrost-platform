import type { LineRow } from '@/api/seatStatus'
import type { StatusWord } from '@/lib/shell/stateWords'
import type { Health } from '@/components/layout/consoleLayoutV0Model'

/**
 * The dot in the engine's seven words: waiting on someone is warn, running is info (activity, not a judgement), idle is boundary (asleep on
 * purpose), no heartbeat cannot be judged. What exactly is the note beside the word.
 */
export function lineDot(r: LineRow): { word: StatusWord; note: string } {
  if (r.ownerCards > 0 || r.status?.waiting_on) return { word: 'warn', note: 'waiting' }
  if (r.thread?.status === 'in_turn') return { word: 'info', note: 'running' }
  if (r.thread == null) return { word: 'unknown', note: 'no heartbeat' }
  return { word: 'boundary', note: r.thread.status }
}

/**
 * The section's counts, only those that were read: a count that never arrived is not 0 (design system: the
 * forbidden words; 2026-11-23 the guest view said "0 reporting · 30 not yet" with statuses unread).
 */
export function linesTitle(p: LinesCountInput): string {
  return ['Lines', linesCounts(p)].join(' · ')
}

type LinesCountInput = { statusesRead: boolean; cardsRead: boolean; reporting: number; notYet: number; forOwner: number }

/** The counts alone, as the section's header shows them beside its name. */
export function linesCounts(p: LinesCountInput): string {
  return [
    p.statusesRead ? `${p.reporting} reporting · ${p.notYet} not yet` : 'statuses not read',
    p.cardsRead ? `${p.forOwner} for you` : 'cards not read',
  ].join(' · ')
}

/**
 * The dot in the four status words: waiting is degraded; a session gone silent or whose host is lost is failing;
 * running and idle are ok; no heartbeat is unknown.
 */
export function lineHealth(d: { word: StatusWord; note: string }): Health {
  if (d.note === 'silent' || d.note === 'host_lost') return 'failing'
  return d.word === 'warn' ? 'degraded' : d.word === 'fail' ? 'failing' : d.word === 'unknown' || d.word === 'pending' ? 'unknown' : 'ok'
}

/** Folds on Work → Activity are remembered under the page's address. */
export const ACTIVITY_FOLD_KEY = 'console#work-activity'
