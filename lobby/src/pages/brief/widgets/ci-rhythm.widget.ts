import { cardWidget } from './card'
import { plural, widget } from './widget'

/** Whether changes reach PROD in time, day by day. A day with too few releases to say is not met. */
export default widget({ block: 'ci-rhythm', make: (_d, card) => {
  if (!card) return undefined
  const w = cardWidget(card, 'health', 'ci'), name = 'main to PROD', row = card.face?.kind === 'vitals' ? card.face.rows[0] : undefined
  // With no standard read there is no goal to be at.
  if (!card.gauge || !row) return { ...w, name, met: null, value: '–', unit: 'not read', say: 'The target and the time were not both read.' }
  const met = card.gauge.good >= card.gauge.of, dark = row.points.filter(p => p.value == null).length
  return {
    ...w, name, met, ...(met ? { tone: undefined } : {}),
    unit: `${card.gauge.good} of ${card.gauge.of} days in time`,
    say: `${w.say.replace(/\.$/, '')}; median ${row.value} from main${dark ? `; ${plural(dark, 'day')} had too few to say` : ''}.`,
  }
} })
