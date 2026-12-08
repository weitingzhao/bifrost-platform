import { describe, expect, it } from 'vitest'
import { defaultS } from '../briefCards'
import type { Block } from '../briefModel'

// 2026-12-07, widget contract (ui-design m_01M99MVXZC): 34 blocks declare S but draw no S view; the frame gives each one
// a default S face from the block it built (name, its row count, its lead, a small bar of shares), summing nothing.
const block = (over: Partial<Block>): Block => ({ id: 'services-users', title: 'Who calls the MCP tools', columns: ['Harness', 'Calls'], rows: [], source: '', ...over })

describe('the default S face', () => {
  it('says the block\'s rows in its first column\'s word, its lead, and its shares as a small bar', () => {
    const c = defaultS(block({ lead: 'claude-code calls most', rows: [[{ text: 'claude-code', share: 0.7 }], [{ text: 'codex', share: 0.3 }]] }))
    expect([c.name, c.main.value, c.main.unit, c.say, c.family, c.state]).toEqual(['Who calls the MCP tools', '2', 'harnesses', 'claude-code calls most', 'S', 'clear'])
    expect(c.chart).toEqual({ kind: 'segments', parts: [{ key: 'grey-1', label: 'claude-code', value: 70, title: 'claude-code 70%' }, { key: 'grey-2', label: 'codex', value: 30, title: 'codex 30%' }] })
  })
  it('says a block with no rows and a reason as not read', () => {
    const c = defaultS(block({ empty: 'catalog not read: 401' }))
    expect([c.state, c.say, c.main.value]).toEqual(['unmeasured', 'catalog not read: 401', '–'])
  })
})
