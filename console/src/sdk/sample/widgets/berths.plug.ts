import { type Plug, shown } from '../../agents/index'

export default {
  id: 'berths', reading: 'boats', name: 'Berths', class: 'now', home: 'docks',
  ask: ['Which boats are stuck at the berth', 'What is loading now'], answers: 'Which boats are at a berth now, and which of them have stopped loading',
  make: shown('boats', 'steps', a => {
    const runs = a.runs.map(r => ({ id: r.id ?? r.text, text: r.text, station: r.step, seconds: r.seconds ?? null, state: r.state })), stuck = runs.filter(r => r.state === 'stopped')
    return {
      value: String(stuck.length), unit: 'stopped', ...(stuck.length ? { tone: 'bad' as const } : {}),
      say: stuck[0] ? `${stuck[0].text} has stopped loading.` : 'Every boat is loading.',
      stops: stuck.map(b => ({ text: b.text, seconds: b.seconds ?? 0, who: 'Docks', say: `${b.text} has stopped loading`, note: 'at its berth' })),
      draw: { as: 'track', stations: a.steps, runs, none: 'No boat is in.' },
    }
  }),
} satisfies Plug
