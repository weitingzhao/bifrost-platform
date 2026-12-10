import type { System } from '../agents/carry.ts'
import { type Plug, start } from '../host'
import { toldAll, wordsOf } from '../told'
import { numbers } from './numbers'

/*
 * A system that is not there: a harbour, with domains, widgets and numbers made up. The engine runs on it with nothing
 * of any other system's. A widget goes on by its file in widgets/ and comes off with it.
 */
const PLUGS = Object.values(import.meta.glob<{ default: Plug }>('./widgets/*.plug.ts', { eager: true })).map(m => m.default)
export const SAMPLE = { root: '#lobby', id: 'harbour', domains: [{ id: 'docks', name: 'Docks', heard: ['docks?'] }, { id: 'ferries', name: 'Ferries', heard: ['ferr(?:y|ies)'] }], plugs: PLUGS,
  heard: { now: ['what is (?:going on|happening)'], health: ['\\bhow (?:is|are)\\b'], debt: ['\\bowed?\\b'] } }
start(SAMPLE)

export default { id: 'harbour', name: 'the harbour', list: async () => toldAll(), read: async id => wordsOf(id, numbers(Date.now())) } satisfies System
