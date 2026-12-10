import { cardWidget } from './card'
import { plural, widget } from './widget'

/** Each CI pipeline with a target against it; one with none is drawn and not judged. */
export default widget({ block: 'ci-issues', make: (_d, card) => {
  if (!card) return undefined
  const w = cardWidget(card, 'health', 'ci'), under = card.exceptions[0], short = card.gauge ? card.gauge.of - card.gauge.good : 0
  // The card also watches its steps; the goal is the pipelines' alone.
  const met = card.gauge ? card.gauge.good >= card.gauge.of : null
  const free = card.face?.kind === 'vitals' ? card.face.rows.filter(r => r.normal == null).length : 0
  const rest = free ? ` ${free} more ${free === 1 ? 'has' : 'have'} no target.` : ''
  // Read, with no target anywhere: no goal, so no vote (undefined, not null).
  if (met == null) return card.state === 'unmeasured' ? { ...w, name: 'CI pipelines', met, value: '–', unit: 'not read' } : { ...w, name: 'CI pipelines', met: undefined, tone: undefined, value: '–', unit: 'no target set', say: 'No CI pipeline has a target.' }
  const line = met ? 'Every pipeline with a target meets it.' : `${plural(short, 'pipeline')} ${short === 1 ? 'passes' : 'pass'} less than ${short === 1 ? 'its' : 'their'} target${under ? `; ${under.text}, ${under.aside}` : ''}.`
  const say = `${line}${rest}`
  return { ...w, name: 'CI pipelines', met, say, ...(met ? { tone: undefined } : { wrong: line }) }
} })
