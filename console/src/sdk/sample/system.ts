import { type Place, systemOf } from '../agents/calls'
import { keepInFiles } from '../agents/keepFile.mjs'
import { type Host, type Plug, start } from '../host'
import { READINGS, asked, numbers } from './numbers'

/*
 * A system that is not there: a harbour, with domains, widgets and numbers made up. The engine runs on it with nothing
 * of any other system's. A widget goes on by its file in widgets/ and comes off with it, or by an agent's call.
 */
const PLUGS = Object.values(import.meta.glob<{ default: Plug }>('./widgets/*.plug.ts', { eager: true })).map(m => m.default)
export const SAMPLE: Host = {
  root: '#lobby', id: 'harbour', domains: [{ id: 'docks', name: 'Docks', heard: ['docks?'] }, { id: 'ferries', name: 'Ferries', heard: ['ferr(?:y|ies)'] }], plugs: PLUGS,
  heard: { now: ['what is (?:going on|happening)'], health: ['\\bhow (?:is|are)\\b'], debt: ['\\bowed?\\b'] },
}
start(SAMPLE)

/** now: the clock. */
export const harbour = (keep: Place['keep'], now: () => number = Date.now): Place => ({
  id: 'harbour', name: 'the harbour', about: 'It is made up, numbers and all: a place to try things, where nothing can be broken.', runs: 'on this machine alone',
  host: SAMPLE, readings: READINGS, ask: async id => asked(id, now()), data: async () => numbers(now()), keep,
})
export default systemOf(harbour(keepInFiles('harbour')))
