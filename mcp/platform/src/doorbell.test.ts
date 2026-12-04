import assert from 'node:assert/strict'
import { test } from 'node:test'
import { presenceBody, ring, settingsFromMcpConfig, type DoorbellIO } from './doorbell.js'
import type { RuntimeDeps } from './runtimeTools.js'

// Origin: 2026-11-14 doorbell test (agent-tool-comm seat). A message to a
// thread that had only read the platform was refused with HTTP 422 "not a
// registered actor"; a background command that waits on the inbox woke an
// idle Claude Code session about 7 s after a message was sent.

function fake(replies: unknown[], opts: { fellBack?: boolean } = {}) {
  const calls: { get: string[]; upload: { path: string; body: string; kind?: string }[] } = { get: [], upload: [] }
  let t = 0
  const deps: RuntimeDeps = {
    get: async (path) => {
      calls.get.push(path)
      t += 1000
      return replies.shift() ?? { messages: [] }
    },
    getText: async () => ({ media_type: 'text/plain', text: '' }),
    send: async () => ({}),
    upload: async (path, body, _ct, headers) => {
      calls.upload.push({ path, body, kind: headers['X-Artifact-Kind'] })
      return { created: true }
    },
    session: () => 'local_test',
    fellBack: () => opts.fellBack ?? false,
  }
  const lines: string[] = []
  const io: DoorbellIO = { deps, out: (l) => lines.push(l), now: () => t }
  return { io, calls, lines, advance: (ms: number) => { t += ms } }
}

test('a waiting message ends the wait with exit 0 and a summary without the body', async () => {
  const f = fake([{ messages: [] }, { actor: 'thread:local_test', messages: [{ message_id: 'm_1', from: 'thread:x', kind: 'note', body: 'secret-ish body' }] }])
  assert.equal(await ring({ minutes: 1, register: true }, f.io), 0)
  assert.match(f.lines[0], /1 message\(s\) for thread:local_test/)
  assert.match(f.lines[1], /m_1 from=thread:x kind=note bytes=15/)
  assert.ok(!f.lines.join('\n').includes('secret-ish'), 'the body is never printed')
})

test('the thread registers itself before waiting, with the same body for one thread', async () => {
  const f = fake([{ messages: [] }, { messages: [{ message_id: 'm_1' }] }])
  await ring({ minutes: 1, register: true }, f.io)
  assert.equal(f.calls.upload.length, 1)
  assert.equal(f.calls.upload[0].body, presenceBody('local_test'))
  assert.equal(f.calls.upload[0].kind, 'report')
  assert.ok(!/\/Users\/|\/home\//.test(f.calls.upload[0].body), 'no local path: the platform refuses one')
  const g = fake([{ messages: [] }, { messages: [{ message_id: 'm_1' }] }])
  await ring({ minutes: 1, register: false }, g.io)
  assert.equal(g.calls.upload.length, 0)
})

test('no message by the deadline is exit 2', async () => {
  const f = fake([])
  // each empty long poll moves the fake clock by 1 s; a 0.05-minute deadline is 3 s
  assert.equal(await ring({ minutes: 0.05, register: false }, f.io), 2)
  assert.ok(f.calls.get.length >= 1)
  assert.match(f.lines.at(-1) ?? '', /no message by the deadline/)
})

test('without a session id it refuses instead of waiting as the host name', async () => {
  const f = fake([], { fellBack: true })
  await assert.rejects(ring({ minutes: 1, register: true }, f.io), /no session id/)
  assert.equal(f.calls.upload.length + f.calls.get.length, 0)
})

test('only the URL and the token key name are taken from an MCP config', () => {
  const text = JSON.stringify({
    mcpServers: {
      'bifrost-platform': {
        env: {
          PLATFORM_API_URL: '${PLATFORM_URL:-http://10.0.0.1:30876}',
          PLATFORM_TOKEN_ENV_KEY: 'PLATFORM_OPERATOR_TOKEN',
          PLATFORM_OPERATOR_TOKEN: '${PLATFORM_OPERATOR_TOKEN}',
        },
      },
    },
  })
  assert.deepEqual(settingsFromMcpConfig(text, 'bifrost-platform', {}), {
    PLATFORM_API_URL: 'http://10.0.0.1:30876',
    PLATFORM_TOKEN_ENV_KEY: 'PLATFORM_OPERATOR_TOKEN',
  })
  assert.equal(settingsFromMcpConfig(text, 'bifrost-platform', { PLATFORM_URL: 'http://h:1' }).PLATFORM_API_URL, 'http://h:1')
  assert.throws(() => settingsFromMcpConfig(text, 'nope', {}), /no server nope/)
})

test('a platform restart is waited out; a refusal is not', async () => {
  // Origin: 2026-11-14 23:32, the doorbell exited on "fetch failed" while the
  // PROD rollout of card #566 replaced the platform api pod.
  let calls = 0
  const f = fake([])
  f.io.deps.get = async () => {
    calls++
    if (calls <= 2) throw new TypeError('fetch failed')
    if (calls === 3) return { messages: [] }
    return { actor: 'thread:local_test', messages: [{ message_id: 'm_9', from: 'controller', kind: 'note', body: '{}' }] }
  }
  const slept: number[] = []
  f.io.sleep = async (ms) => { slept.push(ms); f.advance(ms) }
  assert.equal(await ring({ minutes: 1, register: false }, f.io), 0)
  assert.equal(slept.length, 2)
  // 2026-11-24: the line carries its time, so an outage's start and length can be read from the log.
  assert.ok(f.lines.some((l) => /platform unreachable at \d{4}-\d\d-\d\dT/.test(l)))
  const g = fake([])
  g.io.deps.get = async () => { throw new Error('GET /api/v1/agentrt/messages: HTTP 401 unauthorized') }
  g.io.sleep = async () => {}
  await assert.rejects(ring({ minutes: 1, register: false }, g.io), /401/)
})

test('letters already waiting do not ring; a new one does', async () => {
  // Origin: 2026-11-19, the coordinator: a backlog made the doorbell exit at
  // once every time it started, so it woke nobody for anything new.
  const old = { message_id: 'm_old', from: 'controller', kind: 'note', body: 'x' }
  const f = fake([
    { actor: 'thread:local_test', messages: [old] },
    { actor: 'thread:local_test', messages: [old] },
    { actor: 'thread:local_test', messages: [old, { message_id: 'm_new', from: 'thread:y', kind: 'ask', body: 'yy' }] },
  ])
  const slept: number[] = []
  f.io.sleep = async (ms) => { slept.push(ms); f.advance(ms) }
  assert.equal(await ring({ minutes: 10, register: false }, f.io), 0)
  assert.equal(slept.length, 1, 'it waits between looks while only the old letter is there')
  assert.match(f.lines.join('\n'), /1 letter\(s\) already waiting/)
  assert.ok(f.lines.some((l) => /m_new from=thread:y/.test(l)))
  assert.ok(!f.lines.some((l) => /m_old from=/.test(l)), 'the old letter is not rung for')
})

test('an older letter that comes into view after newer ones are acknowledged does not ring', async () => {
  // Origin: 2026-11-30, the coordinator: with more than 100 unread, acknowledging
  // a batch brought 59 letters from 11-22 to 11-24 into the read, and the
  // doorbell rang for them as new.
  const at = (s: string) => `2026-11-${s}Z`
  const newer = { message_id: 'm_b', from: 'controller', kind: 'note', body: 'x', created_at: at('30T17:00:00') }
  const hidden = { message_id: 'm_a', from: 'controller', kind: 'note', body: 'x', created_at: at('22T09:00:00') }
  const fresh = { message_id: 'm_c', from: 'thread:y', kind: 'ask', body: 'yy', created_at: at('30T17:05:00') }
  const f = fake([
    { actor: 'thread:local_test', messages: [newer] },
    { actor: 'thread:local_test', messages: [hidden] },
    { actor: 'thread:local_test', messages: [hidden, fresh] },
  ])
  f.io.sleep = async (ms) => { f.advance(ms) }
  assert.equal(await ring({ minutes: 10, register: false }, f.io), 0)
  assert.ok(f.lines.some((l) => /m_c from=thread:y/.test(l)), 'the new letter rings')
  assert.ok(!f.lines.some((l) => /m_a from=/.test(l)), 'the older letter is not rung for')
})

// Origin: 2026-12-03 mini-01 wake test. A resumed Codex turn could not read its
// letter (platform away for minutes); the next doorbell took that letter as
// already waiting and never rang again, so the letter sat unread.
test('--ring-waiting rings at once for letters already waiting', async () => {
  const f = fake([{ actor: 'thread:local_test', messages: [{ message_id: 'm_old', from: 'thread:x', kind: 'ask', body: 'hi' }] }])
  assert.equal(await ring({ minutes: 1, register: false, ringWaiting: true }, f.io), 0)
  assert.match(f.lines[0], /1 letter\(s\) already waiting for thread:local_test/)
  assert.match(f.lines[1], /m_old from=thread:x kind=ask bytes=2/)
})

test('without --ring-waiting the same backlog does not ring (control for the test above)', async () => {
  const f = fake([{ messages: [{ message_id: 'm_old', from: 'thread:x', kind: 'ask', body: 'hi' }] }])
  assert.equal(await ring({ minutes: 0.05, register: false }, f.io), 2)
})

// Origin: 2026-12-03, a session stopped its own doorbell with pkill on the command line and stopped about 13
// sessions' doorbells; the --stop line was in AGENT_FLOWS.md, which nobody reads at that moment.
test('the stop line names --stop and TaskStop and warns against pkill by command line', async () => {
  const { STOP_LINE } = await import('./doorbell.js')
  assert.match(STOP_LINE, /--stop/)
  assert.match(STOP_LINE, /TaskStop/)
  assert.match(STOP_LINE, /never pkill/)
})
