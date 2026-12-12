import { blockHome } from '../plugged'
import { cardWidget } from './card'
import { widget } from './widget'

/** What the SDK ordered: how many of its orders are delivered. */
export default widget({
  block: 'plugin-orders',
  make: (d, card) => {
    if (!card) return d.dark.get('plugin-orders')
    if (card.reading) return undefined
    // Counted where its block's line is (the SDK is no domain here: sdk-audit m_01M9KQAW).
    return cardWidget(card, 'build', blockHome('plugin-orders'))
  },
})
