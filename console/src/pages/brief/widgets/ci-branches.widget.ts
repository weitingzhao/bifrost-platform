import { cardWidget } from './card'
import { widget } from './widget'

/** The branches left open for more than a week. An older one than the lineage read reaches back to is not seen; the card says how many days that is. */
export default widget({ block: 'ci-branches', make: (_d, card) => {
  if (!card) return undefined
  const w = cardWidget(card, 'debt', 'ci')
  if (card.state === 'unmeasured' || !card.gauge) return card.say || 'It was not read.'
  const rows = card.face?.kind === 'ageing' ? card.face.rows : [], n = rows.length
  return {
    ...w, name: 'Old branches', value: String(n), unit: n === 1 ? 'branch left open' : 'branches left open', count: { n }, size: 'L',
    say: n ? `The oldest has been open for ${rows[0]!.age}; ${card.scope}.` : `None open for more than a week; ${card.scope}.`,
    rows: rows.map(r => ({ text: r.text, aside: r.age, title: r.title })), draw: { as: 'word' },
  }
} })
