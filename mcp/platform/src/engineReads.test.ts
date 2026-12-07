import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { type EngineReadsDeps, fileOf, refusal, saveEngineReads, statusOfError } from './engineReads.js'

// 10-cockpit/I45, 2026-12-06 21:05 CT: the local Console read PROD's ledger from a snapshot, but the round's Delivered
// card fell back to the line's because the seats read answered 401 with no viewer token. These reads are saved to a
// folder the local Console answers from instead.
const memory = () => {
  const files = new Map<string, string>()
  const gets: string[] = []
  const d: EngineReadsDeps = {
    get: async (p) => { gets.push(p); return p.includes('missing-route') ? { status: 404, body: { error: 'no route' } } : { status: 200, body: { p } } },
    readFile: (f) => files.get(f) ?? null,
    writeFile: (f, data) => { files.set(f, data) },
    now: () => '2026-12-07T05:00:00.000Z',
  }
  return { d, files, gets }
}

describe('save_engine_reads', () => {
  it('saves each read under its hashed name and indexes it', async () => {
    const { d, files, gets } = memory()
    const out = await saveEngineReads({ name: 'plan-10-cockpit', paths: ['/api/v1/agentrt/seats', '/api/v1/lineage?days=2', '/api/v1/agentrt/seats'] }, d, '/snap') as Record<string, unknown>
    assert.deepEqual(gets, ['/api/v1/agentrt/seats', '/api/v1/lineage?days=2'])
    const index = JSON.parse(files.get('/snap/plan-10-cockpit/index.json')!)
    assert.equal(index.reads['/api/v1/lineage?days=2'].file, fileOf('/api/v1/lineage?days=2'))
    assert.deepEqual(JSON.parse(files.get(`/snap/plan-10-cockpit/${fileOf('/api/v1/agentrt/seats')}`)!), { p: '/api/v1/agentrt/seats' })
    assert.equal(out.saved, 2)
    assert.equal(JSON.stringify(out).includes('"p"'), false, 'the answer carries no body')
  })
  it('reads missing.txt when no paths are given, empties it and keeps the index it had', async () => {
    const { d, files } = memory()
    await saveEngineReads({ name: 'a', paths: ['/api/v1/agentrt/seats'] }, d, '/snap')
    files.set('/snap/a/missing.txt', '/api/v1/agentrt/tasks?for=thread:x\n/api/v1/missing-route\n')
    const out = await saveEngineReads({ name: 'a' }, d, '/snap') as Record<string, unknown>
    assert.deepEqual(out.failed, ['/api/v1/missing-route → HTTP 404'])
    assert.equal(out.reads_in_folder, 3)
    assert.equal(files.get('/snap/a/missing.txt'), '')
  })
  // Negative controls: what is never saved, and a name that could leave the folder.
  it('refuses reads about sign-in or secrets, paths out of /api/v1, and a bad name', async () => {
    assert.match(refusal('/api/v1/auth/token')!, /never saved/)
    assert.match(refusal('/api/v1/secrets/list')!, /never saved/)
    assert.match(refusal('/api/v1/../admin')!, /not a platform read/)
    assert.match(refusal('/healthz')!, /not a platform read/)
    assert.equal(refusal('/api/v1/agentrt/ledger/lines/10-cockpit?parent=10-cockpit/G2'), null)
    const { d, gets } = memory()
    const out = await saveEngineReads({ name: 'x', paths: ['/api/v1/auth/whoami', '/api/v1/agentrt/seats'] }, d, '/snap') as Record<string, unknown>
    assert.deepEqual(gets, ['/api/v1/agentrt/seats'])
    assert.equal((out.refused as unknown[]).length, 1)
    assert.match(String((await saveEngineReads({ name: '../up', paths: ['/api/v1/agentrt/seats'] }, d, '/snap') as Record<string, unknown>).error), /name must match/)
  })
  it('turns a platform failure into its status', () => {
    assert.equal(statusOfError(new Error('HTTP 403: forbidden')).status, 403)
    assert.equal(statusOfError(new Error('fetch failed')).status, 502)
  })
})
