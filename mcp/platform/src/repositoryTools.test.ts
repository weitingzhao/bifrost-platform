// Origin: 2026-12-10, m_01M9GN499GQ6GD0DKVAQK6J6HX (agents make, change and retire repositories by a tool).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CHECK_REPOSITORY_DESCRIPTION, repository, REQUEST_REPOSITORY_DESCRIPTION, usersInTheWay, type Run } from './repositoryTools.js'

const user = (kind: string) => ({ read: { 'bifrost-x': '2026-12-10T20:06:00Z' }, repos: [{ users: [{ from: 'bifrost-x', kinds: { [kind]: 1 }, files: [{ file: 'package.json', kind }] }] }] })

/** A shell whose repo_factory.py answers `answer`; the calls it got are kept. */
function shell(answer: string): { calls: string[][]; sh: Run } {
  const calls: string[][] = []
  return { calls, sh: async (file, args) => { calls.push([file, ...args]); return { ok: true, out: file === 'python3' ? answer : '', err: '' } } }
}
const py = (calls: string[][]) => calls.filter(c => c[0] === 'python3')
const env = { BIFROST_WORKSPACE: '/w' }

test('a request carries what was asked and the session, from infra main', async () => {
  const { calls, sh } = shell('{"ok": true, "commit": "abc", "against": []}')
  const out = await repository({ op: 'add', name: 'bifrost-x', domain: 'ui', purpose: 'a thing; $(of) sorts' }, true, { get: async () => ({}), who: 'local_1', sh, env })
  const [call] = py(calls)
  assert.ok(call.includes('--purpose=a thing; $(of) sorts') && call.includes('--who=local_1') && !call.includes('--check'))
  assert.match(String(out.next), /check_repository name=bifrost-x/)
  assert.deepEqual(calls.map(c => c[3]).filter(x => x === 'fetch' || x === 'worktree'), ['fetch', 'worktree', 'worktree'])
})

test('a fetch that met a lock is tried again', async () => {
  const { sh } = shell('{"ok": true}')
  let met = 0
  const locked: Run = async (file, args) => (args[2] === 'fetch' && met++ < 2 ? { ok: false, out: '', err: 'cannot lock ref' } : sh(file, args))
  assert.equal((await repository({ name: 'bifrost-x' }, false, { get: async () => ({}), who: 'w', sh: locked, env, pauseMs: 0 })).ok, true)
  assert.equal(met, 3)
})

test('a check pushes nothing', async () => {
  const { calls, sh } = shell('{"ok": true}')
  await repository({ op: 'add', name: 'bifrost-x' }, false, { get: async () => ({}), who: 'w', sh, env })
  assert.ok(py(calls).every(c => c.includes('--check')))
})

test('one that is used is not retired, and the answer names who; one only mentioned is', async () => {
  const ask = { op: 'retire', name: 'bifrost-x' } as const
  for (const kind of ['build', 'clone', 'cluster-object']) {
    const { calls, sh } = shell('{"ok": true, "commit": "abc"}')
    const out = await repository(ask, true, { get: async () => user(kind), who: 'w', sh, env })
    assert.equal(out.ok, false)
    assert.match(String(out.against), /bifrost-x still uses it .*package\.json.*retire bifrost-x first.*2:06 PM Chicago time.*ten minutes/)
    assert.ok(py(calls).every(c => c.includes('--check')))
  }
  const { calls, sh } = shell('{"ok": true, "commit": "abc"}')
  assert.equal((await repository(ask, true, { get: async () => user('governance'), who: 'w', sh, env })).ok, true)
  assert.equal(py(calls).filter(c => !c.includes('--check')).length, 1)
})

test('one whose users cannot be read is not retired', async () => {
  const { calls, sh } = shell('{"ok": true}')
  const get = async () => { throw new Error('HTTP 404 no repository') }
  const out = await repository({ op: 'retire', name: 'bifrost-x' }, true, { get, who: 'w', sh, env })
  assert.equal(out.ok, false)
  assert.match(String(out.against), /HTTP 404.*every ten minutes/)
  assert.ok(py(calls).every(c => c.includes('--check')))
  assert.throws(() => usersInTheWay({ error: 'down' }))
})

test('what the script could not say is an error, not an ok', async () => {
  const sh: Run = async file => (file === 'python3' ? { ok: false, out: '', err: 'no python3' } : { ok: true, out: '', err: '' })
  const out = await repository({ name: 'bifrost-x' }, false, { get: async () => ({}), who: 'w', sh, env })
  assert.deepEqual([out.ok, /no python3/.test(String(out.error))], [false, true])
})

test('both are found by the words one asks with', () => {
  for (const d of [CHECK_REPOSITORY_DESCRIPTION, REQUEST_REPOSITORY_DESCRIPTION])
    for (const word of ['新建仓库', '建一个仓库', '退役仓库', 'repository']) assert.ok(d.includes(word), word)
})
