import { type Plug, shown } from '../../agents/index'

export default {
  id: 'repairs', reading: 'repairs', name: 'Repairs', class: 'debt', home: 'docks',
  ask: ['What repairs are waiting', 'Which repair has waited the longest'], answers: 'Which repairs wait, and how many days each has',
  make: shown('repairs', 'rows', a => {
    const debts = a.rows.map(r => ({ id: r.id ?? r.text, domain: 'docks', days: r.days ?? null, urgent: !!r.bad, title: r.text })), oldest = [...debts].sort((x, y) => (y.days ?? 0) - (x.days ?? 0))[0]
    return {
      value: String(debts.length), unit: 'waiting', say: oldest ? `${oldest.title} has waited ${oldest.days} days.` : 'None waits.',
      debts, draw: { as: 'age', debts },
    }
  }),
} satisfies Plug
