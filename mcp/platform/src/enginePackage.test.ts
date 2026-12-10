import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { engineAtHand } from './enginePackage.js'

// 2026-12-10, m_01M9GD1T3G: the engine is a package of the Console's, and the copies this server runs from have none.
function world(version: string) {
  const dir = mkdtempSync(join(tmpdir(), 'engine-')), repo = join(dir, 'repo'), kept = join(dir, 'kept')
  mkdirSync(join(dir, 'package')); writeFileSync(join(dir, 'package', 'package.json'), JSON.stringify({ name: 'bifrost-sdk', version }))
  execFileSync('tar', ['-czf', 'it.tgz', 'package'], { cwd: dir })
  const body = readFileSync(join(dir, 'it.tgz')), integrity = `sha512-${createHash('sha512').update(body).digest('base64')}`
  mkdirSync(join(repo, 'console'), { recursive: true })
  const lock = (sum = integrity) => writeFileSync(join(repo, 'console', 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/bifrost-sdk': { version, resolved: 'http://x/it.tgz', integrity: sum } } }))
  lock()
  return { repo, kept, body, lock, found: () => JSON.parse(readFileSync(join(repo, 'node_modules', 'bifrost-sdk', 'package.json'), 'utf8')).version as string }
}
test('the engine is fetched once, as the lock names it, and stands where the Console\'s modules look', async () => {
  const w = world('1.2.3')
  let asked = 0
  const get = async () => { asked++; return w.body }
  await Promise.all([engineAtHand(w.repo, w.kept, get), engineAtHand(w.repo, w.kept, get)])
  assert.equal(w.found(), '1.2.3')
  const was = asked
  await engineAtHand(w.repo, w.kept, get)
  assert.equal(asked, was)
})
test('another file than the lock names is refused', async () => {
  const w = world('1.2.3')
  await assert.rejects(engineAtHand(w.repo, w.kept, async () => new Uint8Array([1])), /not the one the Console's lock names/)
})
test('a Console that has an old one of its own says so; one that has this one is used as it is', async () => {
  const w = world('1.2.3'), own = join(w.repo, 'console', 'node_modules', 'bifrost-sdk')
  mkdirSync(own, { recursive: true }); writeFileSync(join(own, 'package.json'), JSON.stringify({ version: '1.0.0' }))
  await assert.rejects(engineAtHand(w.repo, w.kept, async () => w.body), /has bifrost-sdk 1\.0\.0 and its lock names 1\.2\.3: run npm ci/)
  writeFileSync(join(own, 'package.json'), JSON.stringify({ version: '1.2.3' }))
  await engineAtHand(w.repo, w.kept, async () => { throw new Error('asked') })
})
