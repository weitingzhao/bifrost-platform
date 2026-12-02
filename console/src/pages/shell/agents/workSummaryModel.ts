import type { Tone } from '../owner/ownerModel'
import type { ModuleRow } from './planModuleModel'
import { roundLabel } from '@/domains/plan/readings/rounds'

/*
 * Work's one-sentence summary and its counts (R5:5.5-2, Design v3.6 WorkPage), computed from what plan-view
 * answered, never written by hand. Every count is of the rows a condition picks, not a total less the others;
 * what cannot be read says Unknown with the condition that made it so.
 */

export * from '@/domains/plan/observations/progressNarrative'

/**
 * The summary's lamp and why: attention (yellow) when a step is stopped; otherwise unknown (grey) while the plan view
 * is old or unread or the mainline is Unknown; ok (green) only when none holds, and then only for the round read.
 */
export function summaryLamp({ stale, mainlineUnknown, rows, root }: { stale: boolean; mainlineUnknown: boolean; rows: ModuleRow[]; root: string | null }): { tone: Tone; why: string[] } {
  const round = root ? roundLabel(root) : 'the round'
  const stopped = rows.filter(r => r.stopped > 0).length
  if (stopped) return { tone: 'attention', why: [`${stopped} module${stopped === 1 ? '' : 's'} in ${round} with a stopped step`] }
  const unknown = [
    ...(stale ? [`${round}'s plan view is old or could not be read`] : []),
    ...(mainlineUnknown ? ['the mainline is Unknown'] : []),
  ]
  if (unknown.length) return { tone: 'unknown', why: unknown }
  return { tone: 'ok', why: [`in ${round}, no step stopped`] }
}
