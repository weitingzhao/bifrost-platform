import type { Reading } from '../agents/index'

/* The sample's numbers, all made up. */
const BERTHS = [{ id: 'heron', text: 'The Heron', step: 1, seconds: 2_400, state: 'moving' }, { id: 'tern', text: 'The Tern', step: 1, seconds: 10_800, state: 'stopped' }, { id: 'gull', text: 'The Gull', step: 0, seconds: 600, state: 'waiting' }]
const REPAIRS = [{ id: 'crane', text: 'Crane 2', days: 41, bad: true }, { id: 'ramp', text: 'The east ramp', days: 12, bad: false }]

/** What the harbour can be asked, whether or not a widget shows it. */
export const READINGS: readonly Reading[] = [
  { id: 'boats', means: 'Where each boat in the harbour is, and which have stopped', form: 'steps', domain: 'docks' },
  { id: 'departures', means: 'How many of this week’s ferries left on time', form: 'number', domain: 'ferries' },
  { id: 'repairs', means: 'Each repair that waits, and how many days it has', form: 'rows', domain: 'docks' },
  { id: 'queue', name: 'The wait for a ferry', ask: ['How long do people wait', '等船等多久'], means: 'How long people waited for a ferry, by day, in minutes', form: 'series', domain: 'ferries' },
  { id: 'wind', means: 'How hard the wind blows over the harbour, in knots', form: 'number', domain: 'docks' },
  { id: 'fuel', means: 'How full the fuel tank is, in percent', form: 'number', domain: 'docks' },
  { id: 'lamps', means: 'Each lamp on the pier, and which are out', form: 'rows', domain: 'docks' },
  { id: 'log', means: 'What happened in the harbour lately', form: 'events', domain: null },
  { id: 'tide', means: 'How high the water is, in metres', form: 'number', domain: 'docks' },
]
const DAY = 86_400_000
export function asked(id: string, now: number): unknown {
  const at = new Date(now).toISOString(), ago = (ms: number) => new Date(now - ms).toISOString()
  switch (id) {
    case 'boats': return { form: 'steps', at, steps: ['Waiting', 'Loading', 'Leaving'], runs: BERTHS }
    case 'departures': return { form: 'number', at, value: 78, of: 84 }
    case 'repairs': return { form: 'rows', at, rows: REPAIRS }
    case 'queue': return { form: 'series', at, unit: 'minutes', goal: { by: 'the harbour master’s order 12', better: 'lower', to: 15 }, points: [9, 12, 11, 16, 14, 19, 17].map((value, i) => ({ at: ago((6 - i) * DAY), value })) }
    case 'wind': return { form: 'number', at, value: 14, unit: 'knots' }
    case 'fuel': return { form: 'number', at, value: 62, unit: '%' }
    case 'lamps': return { form: 'rows', at, goal: { by: 'the harbour master’s order 3' }, rows: [{ text: 'Lamp 1', bad: false }, { text: 'Lamp 2', bad: true, aside: 'out since Monday', days: 3 }, { text: 'Lamp 3', bad: false }, { text: 'Lamp 4', bad: false }] }
    case 'log': return { form: 'events', at, events: [{ at: ago(2 * 3_600_000), text: 'The Tern stopped loading', bad: true }, { at: ago(5 * 3_600_000), text: 'The Heron came in', bad: false }] }
  }
  throw new Error('the tide gauge is broken')
}
