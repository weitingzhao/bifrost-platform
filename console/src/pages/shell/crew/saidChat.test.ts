import { describe, expect, it } from 'vitest'
import type { SaidLine } from '@/api/saidStream'
import { chatBlocks, inline, markdown, splitTool, toolsSummary } from './saidChat'

// 2026-12-03 Crew review: the stream showed raw tool lines unlike the harness chat; runs of tools now fold into one summary.
const L = (seq: number, role: string, kind: string, text: string, redacted = false): SaidLine => ({ seq, id: String(seq), at: `2026-12-03T00:00:0${seq % 10}Z`, role, kind, text, redacted })

describe('chatBlocks', () => {
  it('folds a run of tool calls between prose into one block, pairing each result with its call', () => {
    const b = chatBlocks([
      L(1, 'user', 'text', 'hi'),
      L(2, 'assistant', 'text', 'looking'),
      L(3, 'assistant', 'tool_use', 'Bash npx vitest run'),
      L(4, 'tool', 'tool_result', 'ok'),
      L(5, 'assistant', 'tool_use', 'Read a.ts'),
      L(6, 'tool', 'tool_result', 'src', true),
      L(7, 'assistant', 'text', 'done'),
    ])
    expect(b.map(x => x.kind)).toEqual(['typed', 'said', 'tools', 'said'])
    const t = b[2] as Extract<typeof b[number], { kind: 'tools' }>
    expect(t.steps).toEqual([
      expect.objectContaining({ name: 'Bash', input: 'npx vitest run', result: 'ok', redacted: false }),
      expect.objectContaining({ name: 'Read', input: 'a.ts', result: 'src', redacted: true }),
    ])
  })
  it('joins one reply written in pieces', () => {
    const b = chatBlocks([L(1, 'assistant', 'text', 'a'), L(2, 'assistant', 'text', 'b')])
    expect(b).toHaveLength(1)
    expect(b[0]).toMatchObject({ kind: 'said', text: 'a\n\nb' })
  })
  it('keeps a result with no call it can pair with', () => {
    const b = chatBlocks([L(1, 'tool', 'tool_result', 'orphan')])
    expect(b[0]).toMatchObject({ kind: 'tools', steps: [{ name: 'Result', result: 'orphan' }] })
  })
})

describe('toolsSummary', () => {
  const s = (...names: string[]) => names.map(n => ({ ...splitTool(n), result: null, at: '', redacted: false }))
  it('says what was done, one clause per kind, counted', () => {
    expect(toolsSummary(s('Bash x', 'Bash y', 'mcp__Claude_Browser__navigate u', 'SendMessage a b'))).toBe('Ran 2 commands, used the browser, messaged another session')
    expect(toolsSummary(s('Read a'))).toBe('Read a file')
    expect(toolsSummary(s('mcp__bifrost-platform__get_workforce', 'mcp__bifrost-platform__ack_messages'))).toBe('Asked the platform')
    expect(toolsSummary(s('Weird'))).toBe('Used Weird')
    expect(toolsSummary(s('mcp__ccd_turn__wrap_up'))).toBe('Updated the app')
    expect(toolsSummary(s('mcp__claude-artifacts__read_file'))).toBe('Used read file')
  })
})

describe('markdown', () => {
  it('reads paragraphs, lists, bold, code and fences as nodes', () => {
    expect(inline('a **b** `c`')).toEqual([{ t: 'text', s: 'a ' }, { t: 'b', s: 'b' }, { t: 'text', s: ' ' }, { t: 'code', s: 'c' }])
    const m = markdown('## Title\npara\n\n- one\n- two\n\n1. x\n\n```sh\nls\n```')
    expect(m.map(x => x.t)).toEqual(['p', 'ul', 'ol', 'pre'])
    expect(m[3]).toEqual({ t: 'pre', s: 'ls' })
  })
  it('never treats markup as HTML', () => {
    expect(markdown('<img src=x onerror=alert(1)>')).toEqual([{ t: 'p', parts: [{ t: 'text', s: '<img src=x onerror=alert(1)>' }] }])
  })
})
