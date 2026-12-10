import type { Data, Debt, Run } from '../widget'

/* The sample's numbers, all made up. */
export type Harbour = Data & { berths: Run[]; left: number; onTime: number; repairs: Debt[] }
export const numbers = (now: number): Harbour => ({
  now,
  berths: [{ id: 'heron', text: 'The Heron', station: 1, seconds: 2_400, state: 'moving' }, { id: 'tern', text: 'The Tern', station: 1, seconds: 10_800, state: 'stopped' }, { id: 'gull', text: 'The Gull', station: 0, seconds: 600, state: 'waiting' }],
  left: 84, onTime: 78,
  repairs: [{ id: 'crane', domain: 'docks', days: 41, urgent: true, title: 'Crane 2' }, { id: 'ramp', domain: 'docks', days: 12, urgent: false, title: 'The east ramp' }],
})
