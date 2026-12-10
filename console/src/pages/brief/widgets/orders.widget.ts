import { cardWidget } from './card'
import { widget } from './widget'

/** What the SDK ordered: how many orders are handed back or past due, so the next move is the SDK's own. */
export default widget({
  block: 'sdk-orders',
  make: (d, card) => {
    if (!card) return d.dark.get('sdk-orders')
    if (card.reading) return undefined
    const w = cardWidget(card, 'build', 'sdk'), g = card.gauge
    return g?.of ? { ...w, value: String(g.of - g.good), unit: `of ${g.of} open orders wait for the SDK to check` } : w
  },
})
