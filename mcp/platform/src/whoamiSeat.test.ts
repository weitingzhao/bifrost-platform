import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadRoster, type Git } from './roster.js'
import { cardList, seatFields } from './whoamiSeat.js'
import { whoami } from './runtimeTools.js'

const seatsYaml = `seats:
  - {id: 11-station, name: station, domain_id: station, kind: owner, session: local_aaa}
  - {id: 6-compute, domain_id: compute, session: null, liaison: local_bbb}
  - {id: 0-foundation, domain_id: foundation, session: local_ccc, also_domain_ids: [assembly, catalog], mailbox: registered}
temporary:
  - {id: ui-pm-r3, name: ui-pm, domain: "10", domain_id: ui, kind: temporary, session: local_ddd, invited_by: 10-cockpit, dispatched_by: ui-chief, works_for: 11-station, job: "patrol"}
`
const card = `as_of: 2026-11-21
decide_alone:
  - how the bench is built
  - registered laws into rule files
must_answer:
  - where a rule is written
walls:
  - trading and money: D10
`

const git = (files: Record<string, string>): Git => (_cwd, args) => {
  if (args[0] === 'rev-parse') return 'abc1234\n'
  if (args[0] === 'show') {
    const [, path] = args[1].split(':')
    if (path in files) return files[path]
    throw new Error('no such file')
  }
  return ''
}
const env = { BIFROST_WORKSPACE: '/ws' } as NodeJS.ProcessEnv
const roster = (files: Record<string, string>) => () => loadRoster(env, () => '', git(files))

// Origin: 2026-12-02, MCP evaluation part H: after a long session is
// compacted an agent cannot look up its own seat, and asks about things its
// seat decides alone. whoami gives the seat, its domain, decide_alone and
// walls from the identity card, read with the roster send_message uses.
test('whoami names the seat the thread sits and its card', async () => {
  const files = { 'agent-config/charters/seats.yaml': seatsYaml, 'agent-config/charters/cards/11-station.yaml': card }
  const out = seatFields('thread:local_aaa', roster(files))
  assert.equal(out.seat, '11-station')
  assert.equal(out.domain, 'station')
  assert.deepEqual(out.decide_alone, ['how the bench is built', 'registered laws into rule files'])
  assert.deepEqual(out.walls, ['trading and money: D10'])
  assert.match(out.source ?? '', /^bifrost-trade-infra origin\/main@abc1234: .*cards\/11-station\.yaml$/)
  const d = { get: async () => ({ name: 'agentrt', actor: 'thread:local_aaa', may: ['read'] }) } as never
  const full = (await whoami(d, () => out)) as Record<string, unknown>
  assert.equal(full.actor, 'thread:local_aaa')
  assert.equal(full.seat, '11-station')
})

// Control for the case above: a thread not in the roster, or only a seat's
// liaison, is not seated; a roster that cannot be read is seat_error and
// whoami still answers who the caller is.
test('not seated is seat null; an unreadable roster is seat_error', async () => {
  const files = { 'agent-config/charters/seats.yaml': seatsYaml }
  assert.deepEqual(seatFields('thread:local_zzz', roster(files)), { seat: null })
  assert.deepEqual(seatFields('thread:local_bbb', roster(files)), { seat: null })
  assert.deepEqual(seatFields(undefined, roster(files)), { seat: null })
  const broken = seatFields('thread:local_aaa', () => { throw new Error('offline') })
  assert.match(broken.seat_error ?? '', /offline/)
  const d = { get: async () => ({ name: 'agentrt', actor: 'thread:local_aaa' }) } as never
  const full = (await whoami(d, () => broken)) as Record<string, unknown>
  assert.equal(full.name, 'agentrt')
  assert.ok('seat_error' in full)
  const noCard = seatFields('thread:local_aaa', roster(files))
  assert.equal(noCard.seat, '11-station')
  assert.match(noCard.card_error ?? '', /11-station\.yaml/)
})

// 2026-12-02 review of a8d75a905: a seat may also sit other domains
// (also_domain_ids: [a, b]); the roster's field reader stops at a comma, so a
// list of two was cut to its first. Both are read; a seat without it has none.
test('whoami gives every domain a seat also sits', () => {
  const files = { 'agent-config/charters/seats.yaml': seatsYaml }
  assert.deepEqual(seatFields('thread:local_ccc', roster(files)).also_domains, ['assembly', 'catalog'])
  assert.equal('also_domains' in seatFields('thread:local_aaa', roster(files)), false)
})

// 2026-12-06 ui-pm-r3 pilot (10-cockpit's deliver m_01M968EY02AAAAYTE6M43H2RQQ):
// a temporary seat has no card of its own, whoami said card_error, and the
// seat guessed its authority from may. It now says whose brief bounds it,
// decides nothing alone and carries the walls of the seat it works for.
test('a temporary seat is bounded by its brief and stands inside its host seat walls', () => {
  const files = { 'agent-config/charters/seats.yaml': seatsYaml, 'agent-config/charters/cards/11-station.yaml': card }
  const out = seatFields('thread:local_ddd', roster(files))
  assert.equal(out.seat, 'ui-pm-r3')
  assert.equal(out.card_error, undefined)
  assert.deepEqual(out.decide_alone, [])
  assert.deepEqual(out.walls, ['trading and money: D10'])
  assert.match(out.bounds ?? '', /brief from 10-cockpit, inside the walls of 11-station/)
  // Control: an owner seat without its card still says card_error.
  assert.match(seatFields('thread:local_aaa', roster({ 'agent-config/charters/seats.yaml': seatsYaml })).card_error ?? '', /11-station\.yaml/)
})

test('cardList reads one top-level block list', () => {
  assert.deepEqual(cardList(card, 'must_answer'), ['where a rule is written'])
  assert.equal(cardList(card, 'owns'), undefined)
})
