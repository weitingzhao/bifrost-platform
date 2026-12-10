import { type Plug, pct, shown } from '../../agents/index'

const GOAL = 95
export default {
  id: 'on-time', reading: 'departures', name: 'Left on time', class: 'health', home: 'ferries', goal: `${GOAL}% of the ferries leave on time`, goal_by: 'the harbour master',
  ask: ['Do the ferries leave on time', 'How many ferries were late this week'], answers: 'How many of this week’s ferries left on time, beside the goal',
  make: shown('departures', 'number', ({ value: good, of = 0 }) => ({
    value: pct(good, of), unit: `${good} of ${of}`, say: `${of - good} of this week’s ${of} ferries left late.`,
    met: good / of * 100 >= GOAL, share: { good, of }, draw: { as: 'share', good, of, was: null },
  })),
} satisfies Plug
