import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { copiesMemory, cutBytes, entryOf, memoryDir, parseMemoryFile, seatDomainOf, syncOnce, type SyncDeps } from './memorySync.js'

// Origin: 2026-12-01, ISSUE-116 (LAW-18 一): the store held 2 entries while one
// machine kept 525 memory files; writing into the store was left to each agent
// remembering to, and none did.

const file = (origin: string, extra = '') => `---
name: lesson-x
description: a lesson, one line
${extra}metadata:
  type: feedback
  originSessionId: ${origin}
---

The fact.
**Why:** because.
`

function deps(files: Record<string, { text: string; mtime: number }>, seatDomain: string | null = 'coordination') {
  const writes: Record<string, string>[][] = []
  const d: SyncDeps = {
    dir: '/m',
    cli: 'cli-1',
    seatDomain: () => seatDomain ?? undefined,
    write: async (m) => { writes.push(m); return { written: [] } },
    list: () => Object.keys(files),
    read: (p) => files[p.slice(3)].text,
    mtime: (p) => files[p.slice(3)].mtime,
  }
  return { d, writes }
}

describe('memory sync', () => {
  it('reads flat and nested front matter and the body', () => {
    const f = parseMemoryFile('a.md', file('cli-1', 'domain: ui\n'))
    assert.equal(f.name, 'lesson-x')
    assert.equal(f.type, 'feedback')
    assert.equal(f.origin, 'cli-1')
    assert.equal(f.domain, 'ui')
    assert.equal(f.body, 'The fact.\n**Why:** because.')
  })

  it('an entry takes the file\'s domain over the seat\'s, keeps a valid layer and names its source', () => {
    const e = entryOf(parseMemoryFile('a.md', file('c', 'domain: ui\nlayer: between\n')), 'coordination')!
    assert.deepEqual({ domain: e.domain, layer: e.layer, title: e.title, source: e.source }, { domain: 'ui', layer: 'between', title: 'a lesson, one line', source: 'claude:a.md' })
    assert.match(e.text, /\(type: feedback\)$/)
    assert.equal(entryOf(parseMemoryFile('a.md', file('c', 'layer: odd\n')), 'plan')!.layer, 'domain')
    assert.equal(entryOf(parseMemoryFile('a.md', file('c')), undefined), undefined)
  })

  it('copies only this session\'s files, once per change, and never MEMORY.md', async () => {
    const files = {
      'mine.md': { text: file('cli-1'), mtime: 1 },
      'theirs.md': { text: file('cli-2'), mtime: 1 },
      'MEMORY.md': { text: '- index', mtime: 1 },
    }
    const { d, writes } = deps(files)
    const copied = new Map<string, number>()
    assert.equal(await syncOnce(d, copied), 1)
    assert.deepEqual(writes[0].map((w) => w.source), ['claude:mine.md'])
    assert.equal(await syncOnce(d, copied), 0)
    files['mine.md'].mtime = 2
    assert.equal(await syncOnce(d, copied), 1)
    assert.equal(writes.length, 2)
  })

  it('a refused or failed write is tried again next round; no seat and no domain copies nothing', async () => {
    const files = { 'mine.md': { text: file('cli-1'), mtime: 1 } }
    const { d } = deps(files)
    const copied = new Map<string, number>()
    d.write = async () => ({ error: 'unavailable' })
    assert.equal(await syncOnce(d, copied), 0)
    d.write = async () => { throw new Error('fetch failed') }
    assert.equal(await syncOnce(d, copied), 0)
    d.write = async () => ({ written: [] })
    assert.equal(await syncOnce(d, copied), 1)
    const none = deps(files, null)
    assert.equal(await syncOnce(none.d, new Map()), 0)
    assert.equal(none.writes.length, 0)
  })

  it('cuts by bytes, finds the seat\'s domain and the project\'s directory', () => {
    assert.equal(Buffer.byteLength(cutBytes('记'.repeat(100), 200)) <= 200, true)
    assert.equal(cutBytes('short', 200), 'short')
    assert.equal(seatDomainOf('local_a', [{ id: 'x', session: 'local_a' }, { id: 'y', session: 'local_a', domain_id: 'coordination' }]), 'coordination')
    assert.equal(memoryDir('/w/Desktop/stocks', '/h'), '/h/.claude/projects/-w-Desktop-stocks/memory')
  })
  // 2026-12-03: the viewer bridges ran the copy too and every write was
  // refused 401 (about 1,900 a day on foundation.any-role-required).
  it('copies from the full PROD bridge only', () => {
    assert.equal(copiesMemory({}), true)
    assert.equal(copiesMemory({ PLATFORM_TOKEN_ENV_KEY: 'PLATFORM_OPERATOR_TOKEN' }), true)
    assert.equal(copiesMemory({ MCP_BRIDGE_FOCUS: 'prometheus', PLATFORM_TOKEN_ENV_KEY: 'PLATFORM_VIEWER_TOKEN' }), false)
    assert.equal(copiesMemory({ MCP_BRIDGE_FOCUS: 'local', PLATFORM_TOKEN_ENV_KEY: 'PLATFORM_OPERATOR_TOKEN' }), false)
    assert.equal(copiesMemory({ PLATFORM_TOKEN_ENV_KEY: 'PLATFORM_STG_OPERATOR_TOKEN' }), false)
  })
})
