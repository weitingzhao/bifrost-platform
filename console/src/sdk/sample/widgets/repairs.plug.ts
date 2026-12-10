import type { Plug } from '../../agents/index'
import type { Harbour } from '../numbers'

export default {
  id: 'repairs', name: 'Repairs', class: 'debt', home: 'docks',
  ask: ['What repairs are waiting', 'Which repair has waited the longest'], answers: 'Which repairs wait, and how many days each has',
  make: d => {
    const { repairs } = d as Harbour, oldest = [...repairs].sort((a, b) => (b.days ?? 0) - (a.days ?? 0))[0]
    return {
      id: 'repairs', kind: 'debt', domain: 'docks', name: 'Repairs', value: String(repairs.length), unit: 'waiting',
      say: oldest ? `${oldest.title} has waited ${oldest.days} days.` : 'None waits.', debts: repairs, draw: { as: 'age', debts: repairs },
    }
  },
} satisfies Plug
