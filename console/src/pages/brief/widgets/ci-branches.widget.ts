import { cardWidget } from './card'
import { widget } from './widget'

/** The branches left open for more than a week. The lineage reads 30 days back, so an older one is not seen. */
export default widget({ block: 'ci-branches', make: (_d, card) => {
  if (!card) return undefined
  const w = cardWidget(card, 'debt', 'ci')
  if (card.state === 'unmeasured' || !card.gauge) return card.say || 'It was not read.'
  const rows = card.face?.kind === 'ageing' ? card.face.rows : [], n = rows.length
  return {
    ...w, name: 'Old branches', value: String(n), unit: n === 1 ? 'branch left open' : 'branches left open', count: { n }, size: 'L',
    say: n ? `The oldest has been open for ${rows[0]!.age}; the last 30 days are read.` : 'None open for more than a week, in the last 30 days.',
    rows: rows.map(r => ({ text: r.text, aside: r.age, title: r.title })), draw: { as: 'word' },
  }
} })
