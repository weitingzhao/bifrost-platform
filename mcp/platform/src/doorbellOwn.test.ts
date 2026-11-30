import { test } from 'node:test'
import assert from 'node:assert/strict'
import { claimOwn, releaseOwn, stopOwn, type OwnDeps } from './doorbellOwn.js'

// 2026-11-30: two lines stopped their own stray doorbell with
// `pkill -f "doorbell.ts --minutes 1440"`, and every session's doorbell has
// that command line, so others' went too (exit 144). Each session now stops
// only the doorbell it recorded, and a second start replaces the first.
function fake(pid: number, procs: Record<number, string>) {
  const files = new Map<string, string>()
  const killed: number[] = []
  const d: OwnDeps = {
    dir: '/cache',
    read: (p) => files.get(p),
    write: (p, t) => void files.set(p, t),
    remove: (p) => void files.delete(p),
    commandOf: (n) => procs[n],
    kill: (n) => void killed.push(n),
    pid,
  }
  return { d, files, killed }
}

const BELL = 'node tsx bifrost-platform/mcp/platform/src/doorbell.ts --minutes 1440'

test('a second doorbell in a session replaces the first, and touches no other session', () => {
  const { d, files, killed } = fake(200, { 100: BELL, 300: BELL })
  files.set('/cache/local_other.pid', '300\n')
  files.set('/cache/local_me.pid', '100\n')
  assert.equal(claimOwn('local_me', d), true)
  assert.deepEqual(killed, [100])
  assert.equal(files.get('/cache/local_me.pid'), '200\n')
  assert.equal(files.get('/cache/local_other.pid'), '300\n')
})

test('--stop stops only this session\'s doorbell', () => {
  const { d, files, killed } = fake(999, { 100: BELL, 300: BELL })
  files.set('/cache/local_me.pid', '100\n')
  files.set('/cache/local_other.pid', '300\n')
  assert.equal(stopOwn('local_me', d), true)
  assert.deepEqual(killed, [100])
  assert.equal(files.has('/cache/local_me.pid'), false)
  assert.equal(files.get('/cache/local_other.pid'), '300\n')
})

test('a stale file naming a process that is no longer a doorbell stops nothing', () => {
  const { d, files, killed } = fake(999, { 100: '/usr/bin/vim notes.md' })
  files.set('/cache/local_me.pid', '100\n')
  assert.equal(stopOwn('local_me', d), false)
  assert.deepEqual(killed, [])
  assert.equal(files.has('/cache/local_me.pid'), false)
  // positive control: nothing recorded, nothing stopped
  assert.equal(stopOwn('local_none', d), false)
})

test('a doorbell forgets its file on exit only if the file still names it', () => {
  const { d, files } = fake(200, {})
  files.set('/cache/local_me.pid', '200\n')
  releaseOwn('local_me', d)
  assert.equal(files.has('/cache/local_me.pid'), false)
  files.set('/cache/local_me.pid', '201\n')
  releaseOwn('local_me', d)
  assert.equal(files.get('/cache/local_me.pid'), '201\n')
})

test('a session id that is not a file name is refused', () => {
  const { d } = fake(1, {})
  assert.throws(() => stopOwn('../etc/passwd', d))
})
