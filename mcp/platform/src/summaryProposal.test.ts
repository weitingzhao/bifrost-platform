import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { PROPOSAL_FORMAT, proposalBody, proposeSummary } from './summaryProposal.js'

// 2026-12-08, BRIEF-SPEC 5l: an agent arranges a summary for its subject from what the widgets can answer; the
// proposal names only widgets a summary can hold, each in one place, and nothing is kept until the user keeps it.
const registry = {
  classes: [{ id: 'now' }, { id: 'health' }],
  domains: [{ id: 'ci' }],
  blocks: [
    { id: 'sdk-alignment', product: 'brief', kind: 'block' },
    { id: 'widget-inventory', product: 'brief', kind: 'block' },
    { id: 'plan-items', product: 'plan', kind: 'block' },
    { id: 'city', product: 'scene', kind: 'scene' },
  ],
}

test('turns the layout into the page body: groups as group-<n> in reading order', () => {
  const b = proposalBody({ page: 'health-ci', theme: 'how far the SDK has got', why: 'gaps first',
    layout: [{ group: 'Do the widgets keep the standard', size: 'XL', blocks: ['sdk-alignment', 'widget-inventory'] }, 'plan-items'],
    reasons: { 'sdk-alignment': 'the gap by line', 'not-here': 'x' } }, registry)
  assert.ok(!('error' in b))
  assert.equal(b.format, PROPOSAL_FORMAT)
  assert.deepEqual(b.blocks, ['group-1', 'plan-items'])
  assert.deepEqual(b.groups['group-1'], { title: 'Do the widgets keep the standard', size: 'XL', blocks: ['sdk-alignment', 'widget-inventory'] })
  assert.deepEqual(b.reasons, { 'sdk-alignment': 'the gap by line' })
})

test('refuses what a summary cannot hold, a widget twice, a page that is of no class', () => {
  const at = (layout: Parameters<typeof proposalBody>[0]['layout'], page = 'health-ci') =>
    proposalBody({ page, theme: 't', why: 'w', layout }, registry)
  assert.match((at(['city']) as { error: string }).error, /not widgets a summary can hold.*city/)
  assert.match((at(['sdk-alignment', { group: 'g', size: 'L', blocks: ['sdk-alignment'] }]) as { error: string }).error, /one place only/)
  for (const page of ['nope', 'sdk', 'my-morning']) assert.match((at(['sdk-alignment'], page) as { error: string }).error, /<class>-<domain>.*now, health/)
})

test('stores the body and answers the address the page opens it at', async () => {
  let stored = ''
  const out = await proposeSummary({ page: 'health-ci', theme: 't', why: 'w', layout: ['sdk-alignment'] },
    async () => registry, async i => { stored = i.content; assert.equal(i.media_type, 'application/json'); return { ok: true } }) as { address: string; proposal: string }
  const hex = createHash('sha256').update(stored, 'utf8').digest('hex')
  assert.equal(out.proposal, `sha256:${hex}`)
  assert.equal(out.address, `#brief?lead=health&at=ci&proposal=${hex}`)
  const failed = await proposeSummary({ page: 'health-ci', theme: 't', why: 'w', layout: ['sdk-alignment'] }, async () => ({ error: 'not_scanned' }), async () => ({}))
  assert.match((failed as { error: string }).error, /registry was not read: not_scanned/)
})

test('a page of one class is named by its class and its domain, or all', async () => {
  const body = (page: string) => proposalBody({ page, theme: 't', why: 'w', layout: ['sdk-alignment'] }, registry)
  assert.ok(!('error' in body('health-ci')))
  assert.match((body('health-mars') as { error: string }).error, /no domain is called mars: all, ci/)
  const at = async (page: string) => (await proposeSummary({ page, theme: 't', why: 'w', layout: ['sdk-alignment'] }, async () => registry, async () => ({ ok: true })) as { address: string }).address
  assert.match(await at('health-ci'), /^#brief\?lead=health&at=ci&proposal=[0-9a-f]{64}$/)
  assert.match(await at('now-all'), /^#brief\?lead=now&proposal=[0-9a-f]{64}$/)
})
