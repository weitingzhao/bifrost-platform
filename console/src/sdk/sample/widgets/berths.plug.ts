import type { Plug } from '../../agents/index'
import type { Harbour } from '../numbers'

export default {
  id: 'berths', reading: 'boats', name: 'Berths', class: 'now', home: 'docks',
  ask: ['Which boats are stuck at the berth', 'What is loading now'], answers: 'Which boats are at a berth now, and which of them have stopped loading',
  make: d => {
    const { berths } = d as Harbour, stuck = berths.filter(b => b.state === 'stopped')
    return {
      id: 'berths', kind: 'now', domain: 'docks', name: 'Berths', value: String(stuck.length), unit: 'stopped', ...(stuck.length ? { tone: 'bad' as const } : {}),
      say: stuck[0] ? `${stuck[0].text} has stopped loading.` : 'Every boat is loading.',
      stops: stuck.map(b => ({ text: b.text, seconds: b.seconds ?? 0, who: 'Docks', say: `${b.text} has stopped loading`, note: 'at its berth' })),
      draw: { as: 'track', stations: ['Waiting', 'Loading', 'Leaving'], runs: berths, none: 'No boat is in.' },
    }
  },
} satisfies Plug
