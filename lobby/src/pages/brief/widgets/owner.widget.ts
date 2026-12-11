import { cardWidget } from './card'
import { type Widget, ago, plural, widget } from './widget'

/** The cards that wait on the Owner: they stop nothing by themselves, so they are said and not counted as stopped. */
export default widget({ block: 'needs-owner', asks: true, make: (_d, card) => {
  if (!card) return undefined
  const w = cardWidget(card, 'now')
  if (w.value === '–') return { ...w, name: 'Waiting on you', tone: undefined } as Widget
  const runs = card.face?.kind === 'stations' ? card.face.runs : [], oldest = Math.max(0, ...runs.map(r => r.seconds ?? 0))
  return { ...w, name: 'Waiting on you', value: String(runs.length), unit: runs.length === 1 ? 'card' : 'cards', tone: undefined, stops: [], say: runs.length ? `${plural(runs.length, 'card')} for you to decide, the oldest ${ago(oldest)}.` : 'No card waits on you.', ...(runs.length ? { asks: `${plural(runs.length, 'card')} ${runs.length === 1 ? 'waits' : 'wait'} on you, the oldest ${ago(oldest)}` } : {}) }
} })
