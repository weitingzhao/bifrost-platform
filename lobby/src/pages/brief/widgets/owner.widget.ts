import { cardWidget } from './card'
import { type Run, type Stop, type Widget, ago, plural, widget } from './widget'

/** What waits on the Owner: the cards and questions put to him, and the alerts that he alone can clear (Stop.yours), by
 *  the same read as Firing alerts. None of it is counted as stopped here: an alert is, once, where it fires. */
export default widget({ block: 'needs-owner', with: ['telemetry-alerts'], asks: true, make: (d, card) => {
  const alerts = d.cards.get('telemetry-alerts'), gone = d.dark.has('telemetry-alerts') || alerts?.state === 'unmeasured'
  if (!card || (!alerts && !gone)) return undefined
  const fired: Stop[] = alerts?.counted && 'stops' in alerts.counted ? alerts.counted.stops.filter(s => s.yours) : []
  // Two alerts of one thing to do are one thing.
  const hands = [...new Map([...fired].sort((a, b) => a.seconds - b.seconds).map(s => [s.yours!, s])).values()].reverse(), first = hands[0]
  const todo = first && `${first.yours}${hands.length > 1 ? `, and ${hands.length - 1} more to do` : ''}: it has waited ${ago(first.seconds)}`
  const w = cardWidget(card, 'now'), unread = gone ? { unread: ['firing alerts'] } : {}
  if (w.value === '–') return { ...w, ...unread, name: 'Waiting on you', tone: undefined, ...(todo ? { asks: todo } : {}) } as Widget
  const runs: Run[] = card.face?.kind === 'stations' ? card.face.runs as Run[] : [], n = runs.length, oldest = ago(Math.max(0, ...runs.map(r => r.seconds ?? 0)))
  const say = [...(todo ? [`${todo}.`] : []), ...(n ? [`${plural(n, 'card')} for you to decide, the oldest ${oldest}.`] : todo ? [] : ['No card waits on you.'])].join(' ')
  return {
    ...w, ...unread, name: 'Waiting on you', value: String(n + hands.length), unit: hands.length ? 'to do' : n === 1 ? 'card' : 'cards', tone: undefined, stops: [], say, whole: say,
    ...(w.draw.as === 'track' ? { draw: { ...w.draw, runs: [...hands.map((s, i) => ({ id: `alert-${i}`, text: s.yours!, title: s.say, station: 1, seconds: s.seconds, state: 'waiting' as const })), ...w.draw.runs] } } : {}),
    ...(todo || n ? { asks: [...(todo ? [todo] : []), ...(n ? [`${plural(n, 'card')} ${n === 1 ? 'waits' : 'wait'} on you, the oldest ${oldest}`] : [])].join('; ') } : {}),
  }
} })
