import { cardWidget } from './card'
import { plural, widget } from './widget'

/** Each CI pipeline against its bar: the standard's target, else what it passed the window before. */
export default widget({ block: 'ci-issues', make: (_d, card) => {
  if (!card) return undefined
  const w = cardWidget(card, 'health', 'ci'), under = card.exceptions[0], short = card.gauge ? card.gauge.of - card.gauge.good : 0
  // The card also watches its steps; the goal is the pipelines' alone.
  const met = card.gauge ? card.gauge.good >= card.gauge.of : null
  if (met == null) return { ...w, name: 'CI pipelines', met, value: '–', unit: 'not read' }
  const say = met ? 'Every pipeline passes as often as it should.' : `${plural(short, 'pipeline')} ${short === 1 ? 'passes' : 'pass'} less than ${short === 1 ? 'it' : 'they'} should${under ? `; ${under.text}, ${under.aside}` : ''}.`
  return { ...w, name: 'CI pipelines', met, say, ...(met ? { tone: undefined } : { wrong: say }) }
} })
