import { cardWidget } from './card'
import { plural, widget } from './widget'

const listed = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)

/** Whether changes reach PROD in time, day by day. A day with too few releases to say is not met. */
export default widget({ block: 'ci-rhythm', with: ['ci-stuck'], make: (d, card) => {
  if (!card) return undefined
  const w = cardWidget(card, 'health', 'ci'), name = 'main to PROD', row = card.face?.kind === 'vitals' ? card.face.rows[0] : undefined
  // With no standard read there is no goal to be at.
  if (!card.gauge || !row) return { ...w, name, met: null, value: '–', unit: 'not read', say: 'The target and the time were not both read.' }
  const met = card.gauge.good >= card.gauge.of, dark = row.points.filter(p => p.value == null).length
  // It times only what arrived, so a thing that never does would be read as fast: those are named in the first words.
  const way = d.cards.get('ci-stuck')?.face, stuck = way?.kind === 'stations' ? way.runs.filter(r => r.state === 'stopped').map(r => r.text) : []
  const [sent = '', where = ''] = w.say.replace(/\.$/, '').split(/ (?=to PROD)/)
  const said = stuck.length ? `${sent}; ${listed([...new Set(stuck)])} stuck, not counted.${where ? ` ${where[0]!.toUpperCase()}${where.slice(1)},` : ''} ${where ? 'median' : 'Median'}` : `${[sent, where].filter(Boolean).join(' ')}, median`
  return {
    ...w, name, met, ...(met ? { tone: undefined } : {}),
    unit: `${card.gauge.good} of ${card.gauge.of} days in time`,
    say: `${said} ${row.value} from main.${dark ? ` ${plural(dark, 'day')} had too few to say.` : ''}`,
  }
} })
