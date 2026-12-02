import { test } from 'node:test'
import assert from 'node:assert/strict'
import { staleLine, writeStamp, type StampDeps } from './codeStamp.js'

// Origin: 2026-12-02, a session could not pass report_status's wait: its MCP
// server had loaded the tools at the session's start, before wait landed, and
// nothing said a restart would bring it. The doorbell now says so when commits
// since the server's start touched mcp/platform/src; none touched is silent
// (the control), and so is a session with no stamp.
function deps(files: Map<string, string>, log: string): StampDeps {
  return {
    dir: '/c',
    repo: '/r',
    git: (args) => (args[0] === 'rev-parse' ? 'abcdef1234567' : log),
    read: (p) => files.get(p),
    write: (p, t) => void files.set(p, t),
  }
}

test('the doorbell says when the MCP code has moved on since the server started', () => {
  const files = new Map<string, string>()
  writeStamp('local_0123abcd', deps(files, ''))
  assert.match(files.get('/c/local_0123abcd.json') ?? '', /"sha":"abcdef1234567"/)
  assert.equal(staleLine('local_0123abcd', deps(files, '')), undefined)
  const line = staleLine('local_0123abcd', deps(files, 'aaa1111\nbbb2222'))
  assert.match(line ?? '', /runs abcdef123; 2 commit\(s\) since changed mcp\/platform\/src: restart/)
  assert.equal(staleLine('local_none', deps(files, 'aaa1111')), undefined)
  assert.equal(staleLine('../x', deps(files, 'aaa1111')), undefined)
})
