import { cardWidget } from './card'
import { widget } from './widget'

/** What the SDK ordered: how many of its orders are delivered. */
export default widget({
  block: 'sdk-orders',
  make: (d, card) => {
    if (!card) return d.dark.get('sdk-orders')
    if (card.reading) return undefined
    return cardWidget(card, 'build', 'sdk')
  },
})
