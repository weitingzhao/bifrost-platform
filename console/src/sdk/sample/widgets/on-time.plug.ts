import type { Plug } from '../../host'
import type { Harbour } from '../numbers'
import { pct } from '../../widget'

const GOAL = 95
export default {
  id: 'on-time', reading: 'departures', name: 'Left on time', class: 'health', home: 'ferries', goal: `${GOAL}% of the ferries leave on time`, goal_by: 'the harbour master',
  ask: ['Do the ferries leave on time', 'How many ferries were late this week'], answers: 'How many of this week’s ferries left on time, beside the goal',
  make: d => {
    const { left, onTime } = d as Harbour
    return {
      id: 'on-time', kind: 'health', domain: 'ferries', name: 'Left on time', value: pct(onTime, left), unit: `${onTime} of ${left}`,
      say: `${left - onTime} of this week’s ${left} ferries left late.`, met: onTime / left * 100 >= GOAL, share: { good: onTime, of: left }, draw: { as: 'share', good: onTime, of: left, was: null },
    }
  },
} satisfies Plug
