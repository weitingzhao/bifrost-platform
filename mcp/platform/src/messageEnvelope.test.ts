import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { buildEnvelope, parseEnvelope, present, wholeUnderAuto } from './messageEnvelope.js'
import { STATUS_BOARD, ack, forgetKeptMessagesForTests, readMessage, reportStatus, send, waitDetailed } from './messageTools.js'
import type { RuntimeDeps } from './runtimeTools.js'

// Origin: 2026-11-14, ISSUE-7: seats talk through the platform to
// save tokens (agent-tool-comm design v1 §4). That day the main coordinator
// thread took about 1000 automatic seat summaries and was compacted about 95
// times; a message in a model's context is paid for on every later turn.

function deps(unread: unknown[] = []) {
  const calls: { kind: string; path: string; body?: unknown }[] = []
  const d: RuntimeDeps = {
    get: async (path) => { calls.push({ kind: 'get', path }); return { actor: 'thread:local_t', messages: unread } },
    getText: async () => ({ media_type: 'text/plain', text: '' }),
    send: async (_m, path, body) => {
      calls.push({ kind: 'send', path, body })
      if (path.endsWith('/ack')) return { acknowledged: (body as { message_ids: string[] }).message_ids }
      return { message_id: 'm_new' }
    },
    upload: async () => ({}),
    session: () => 'local_t',
    fellBack: () => false,
  }
  return { d, calls }
}

describe('envelope', () => {
  it('a typed message is stored as JSON under the kind its type maps to', async () => {
    const { d, calls } = deps()
    await send({ to: 'seat:ci', type: 'status', summary: 'U01 pushed to ready/, waiting for CI', refs: ['sha256:' + 'a'.repeat(64)] }, d)
    const sent = calls[0].body as { kind: string; body: string }
    assert.equal(sent.kind, 'note')
    assert.deepEqual(parseEnvelope(sent.body), { v: 1, type: 'status', summary: 'U01 pushed to ready/, waiting for CI', refs: ['sha256:' + 'a'.repeat(64)] })
    for (const [type, kind] of [['ask', 'ask'], ['decide', 'ask'], ['deliver', 'handover'], ['note', 'note']] as const) {
      assert.equal((buildEnvelope({ type, summary: 's' }) as { kind: string }).kind, kind)
    }
  })

  it('refuses what would mislead the receiver or not fit', async () => {
    const { d, calls } = deps()
    assert.match(String(((await send({ to: 'owner', type: 'ask' }, d)) as { error: string }).error), /needs a summary/)
    assert.match(String(((await send({ to: 'owner', type: 'ask', summary: 'a\nb' }, d)) as { error: string }).error), /one line/)
    assert.match(String(((await send({ to: 'owner', type: 'deliver', summary: 's', kind: 'note' }, d)) as { error: string }).error), /leave kind out/)
    assert.match(String(((await send({ to: 'owner', kind: 'note', body: 'x', summary: 's' }, d)) as { error: string }).error), /go with a type/)
    assert.match(String(((await send({ to: 'owner', type: 'note', summary: 's', body: 'x'.repeat(9000) }, d)) as { error: string }).error), /artifact/)
    assert.match(String(((await send({ to: 'owner', body: 'x' }, d)) as { error: string }).error), /needs kind and body/)
    assert.equal(calls.length, 0)
  })

  it('an untyped message is sent as before', async () => {
    const { d, calls } = deps()
    await send({ to: 'thread:x', kind: 'handover', body: 'do block 55' }, d)
    assert.deepEqual(calls[0].body, { to: 'thread:x', kind: 'handover', body: 'do block 55' })
  })
})

// Origin: 2026-12-01, Audit (LAW-7 three, LAW-9 six): of 205 deliver letters from
// 11-24 to 11-30 none carried all six parts; the type had no place for them.
describe('deliver parts', () => {
  const all = { done: 'd', evidence: 'e', where: 'w', unverified: 'u', cost: 'c', after: 'a' }

  it('a whole hand-over keeps its six parts as fields and the receiver sees them', async () => {
    const { d, calls } = deps()
    const out = await send({ to: 'thread:x', type: 'deliver', summary: 's', deliver: { ...all, cost: '  c  ' } }, d) as Record<string, unknown>
    assert.equal(out.missing_parts, undefined)
    const body = (calls[0].body as { body: string }).body
    assert.deepEqual(parseEnvelope(body)?.deliver, all)
    assert.deepEqual(present({ message_id: 'm_1', kind: 'handover', body }, 'auto').deliver, all)
  })

  it('a hand-over lacking parts is still sent and the answer names what it lacks', async () => {
    const { d, calls } = deps()
    const out = await send({ to: 'thread:x', type: 'deliver', summary: 's', deliver: { done: 'd', where: ' ' } }, d) as Record<string, unknown>
    assert.equal(calls.length, 1)
    assert.equal(out.message_id, 'm_new')
    assert.deepEqual(out.missing_parts, ['evidence', 'where', 'unverified', 'cost', 'after'])
    const none = await send({ to: 'thread:x', type: 'deliver', summary: 's' }, deps().d) as Record<string, unknown>
    assert.equal((none.missing_parts as string[]).length, 6)
  })

  it('parts go only with type deliver and stay short', async () => {
    const { d, calls } = deps()
    assert.match(String(((await send({ to: 'x', type: 'note', summary: 's', deliver: all }, d)) as { error: string }).error), /type deliver/)
    assert.match(String(((await send({ to: 'x', kind: 'note', body: 'b', deliver: all }, d)) as { error: string }).error), /go with a type/)
    assert.match(String(((await send({ to: 'x', type: 'deliver', summary: 's', deliver: { done: 'x'.repeat(1501) } }, d)) as { error: string }).error), /deliver.done/)
    assert.equal(calls.length, 0)
  })

  it('other types answer as before', async () => {
    const out = await send({ to: 'x', type: 'status', summary: 's' }, deps().d) as Record<string, unknown>
    assert.deepEqual(out, { message_id: 'm_new' })
  })
})

describe('summaries', () => {
  const status = { message_id: 'm_1', from: 'seat:ci', kind: 'note', body: JSON.stringify({ v: 1, type: 'status', summary: 'green', text: 'long detail '.repeat(100) }) }
  const handover = { message_id: 'm_2', from: 'thread:liaison', kind: 'handover', body: 'Block 55: read-only checks\nstep 1 …' }
  const plainNote = { message_id: 'm_3', from: 'thread:x', kind: 'note', body: 'first line\nsecond line' }

  beforeEach(() => forgetKeptMessagesForTests())

  it('auto gives what is to be acted on whole and notices as their summary', () => {
    assert.equal(wholeUnderAuto(status), false)
    assert.equal(wholeUnderAuto(handover), true)
    assert.equal(wholeUnderAuto(plainNote), false)
    const s = present(status, 'auto')
    assert.equal(s.summary, 'green')
    assert.equal(s.body_omitted, true)
    assert.equal(s.text, undefined)
    assert.ok(!('body' in s))
    assert.equal(present(handover, 'auto').body, handover.body)
    assert.equal(present(plainNote, 'auto').summary, 'first line')
    assert.equal(present(status, 'full').text, 'long detail '.repeat(100))
    assert.equal(present(handover, 'summary').body_omitted, true)
    // 2026-12-04, ledger 8-2-comm-desk/I27: a fanned letter names the team: or up address it came through.
    const fanned = { ...status, body: JSON.stringify({ ...JSON.parse(status.body), via: 'team:8-2-comm-desk' }) }
    assert.equal(present(fanned, 'summary').via, 'team:8-2-comm-desk')
    assert.equal(present(status, 'summary').via, undefined)
  })

  it('a left-out body is read with read_message before ack, not after', async () => {
    const { d, calls } = deps([status, handover])
    const got = (await waitDetailed({ timeout_seconds: 0 }, d)) as { messages: Record<string, unknown>[]; omitted_note?: string }
    assert.equal(got.messages.length, 2)
    assert.match(got.omitted_note ?? '', /read_message/)
    const read = (await readMessage({ message_id: 'm_1' }, d)) as { message: Record<string, unknown> }
    assert.equal(read.message.text, 'long detail '.repeat(100))
    assert.equal(calls.filter((c) => c.kind === 'get').length, 1, 'served from what wait_for_messages saw')
    await ack({ message_ids: ['m_1'] }, d)
    const { d: empty } = deps([])
    assert.match(String(((await readMessage({ message_id: 'm_1' }, empty)) as { error: string }).error), /no unread message/)
  })

  it('a body not seen in this process is fetched again from the unread inbox', async () => {
    const { d, calls } = deps([plainNote])
    const read = (await readMessage({ message_id: 'm_3' }, d)) as { message: Record<string, unknown> }
    assert.equal(read.message.body, plainNote.body)
    assert.deepEqual(calls, [{ kind: 'get', path: '/api/v1/agentrt/messages?wait=0&limit=100' }])
  })

  it('the summary of a status is much smaller than its whole body', () => {
    const whole = JSON.stringify(present(status, 'full')).length
    const summary = JSON.stringify(present(status, 'auto')).length
    assert.ok(summary * 5 < whole, `${summary} vs ${whole}`)
  })
})

// 2026-11-17 (ISSUE-1: progress was asked for because Ops did not show it;
// after card #587, no route of its own): report_status is a "status" message
// to the status board whose text is the status fields; the summary is what
// the line is doing, one line, cut to the summary bound.
describe('report_status', () => {
  it('sends the fields as a status envelope to the board', async () => {
    const { d, calls } = deps()
    await reportStatus({ goal: 'g', doing: 'release\nthe batch', percent: 40, percent_basis: '2 of 5', next: 'n' }, d)
    const sent = calls[0].body as { to: string; kind: string; body: string }
    assert.equal(calls[0].path, '/api/v1/agentrt/messages')
    assert.equal(sent.to, STATUS_BOARD)
    assert.equal(sent.kind, 'note')
    const env = parseEnvelope(sent.body) as { type: string; summary: string; text: string }
    assert.equal(env.type, 'status')
    assert.equal(env.summary, 'release the batch')
    assert.deepEqual(JSON.parse(env.text), { goal: 'g', doing: 'release\nthe batch', percent: 40, percent_basis: '2 of 5', next: 'n' })
  })
  it('a long doing is cut in the summary, kept whole in the text', async () => {
    const { d, calls } = deps()
    await reportStatus({ goal: 'g', doing: 'x'.repeat(500), percent: 1, percent_basis: 'b', waiting_on: 'CI', next: 'n' }, d)
    const env = parseEnvelope((calls[0].body as { body: string }).body) as { summary: string; text: string }
    assert.ok(env.summary.length <= 200)
    assert.equal(JSON.parse(env.text).doing.length, 500)
    assert.equal(JSON.parse(env.text).waiting_on, 'CI')
  })
  // 2026-11-30, LAW-6 八 (s16 waits): a wait goes in four parts, and its what
  // stands in as waiting_on when that text is left out.
  it('sends a wait in four parts, and its what as waiting_on when none is given', async () => {
    const { d, calls } = deps()
    const wait = { what: 'roster:audit', since: '2026-11-30T13:00:00Z', max_minutes: 240, escalate_to: 'roster:chief-of-staff' }
    await reportStatus({ goal: 'g', doing: 'd', percent: 1, percent_basis: 'b', next: 'n', wait }, d)
    const text = JSON.parse((parseEnvelope((calls[0].body as { body: string }).body) as { text: string }).text)
    assert.deepEqual(text.wait, wait)
    assert.equal(text.waiting_on, 'roster:audit')
  })
})

// 2026-12-02, LANE-COMMTASK: work handed by note letters carried no order and
// no state. A task letter carries its work order; its later letters name it
// in task_id.
describe('task letters', () => {
  const order = { task: 'run the gate tests', repo: 'bifrost-platform', acceptance: 'go test ./internal/bus/... passes' }
  it('a task is sent as kind handover, not as an ask the four-hour watch rings', () => {
    const b = buildEnvelope({ type: 'task', summary: 'gate tests', task: { ...order, priority: 'urgent', need_by: '2026-12-03T18:00:00-06:00' } })
    assert.ok(!('error' in b))
    assert.equal(b.kind, 'handover')
    assert.deepEqual(JSON.parse(b.body).task.priority, 'urgent')
  })
  it('a task needs task, repo and acceptance, and a real need_by', () => {
    assert.match(String((buildEnvelope({ type: 'task', summary: 's' }) as { error: string }).error), /work order/)
    assert.match(String((buildEnvelope({ type: 'task', summary: 's', task: { ...order, acceptance: ' ' } }) as { error: string }).error), /acceptance/)
    assert.match(String((buildEnvelope({ type: 'task', summary: 's', task: { ...order, need_by: 'tomorrow' } }) as { error: string }).error), /RFC 3339/)
    assert.match(String((buildEnvelope({ type: 'note', summary: 's', task: order }) as { error: string }).error), /type task/)
  })
  // 2026-12-05, letter m_01M93WMX9V: the out-of-domain readings match a task's changes by executor and the paths it was given.
  it('a task may state the paths it may change, as prefixes inside its repository', () => {
    const b = buildEnvelope({ type: 'task', summary: 's', task: { ...order, scope: ['api/internal/bus/', 'mcp/platform/src/doorbell.ts'] } })
    assert.ok(!('error' in b))
    assert.deepEqual(JSON.parse(b.body).task.scope, ['api/internal/bus/', 'mcp/platform/src/doorbell.ts'])
    for (const bad of ['/etc/passwd', '../other', 'a/../b', 'a b']) {
      assert.match(String((buildEnvelope({ type: 'task', summary: 's', task: { ...order, scope: [bad] } }) as { error: string }).error), /path prefixes/)
    }
    assert.match(String((buildEnvelope({ type: 'task', summary: 's', task: { ...order, scope: Array(21).fill('a/') } }) as { error: string }).error), /at most 20/)
  })
  it('a verdict or a new priority names its task', () => {
    const id = 'm_01M8WZ3TEC5HPQCHK0RC0MXCXQ'
    assert.match(String((buildEnvelope({ type: 'note', summary: 's', verdict: 'accepted' }) as { error: string }).error), /task_id/)
    assert.match(String((buildEnvelope({ type: 'note', summary: 's', task_id: 'x', verdict: 'accepted' }) as { error: string }).error), /message id/)
    const ok = buildEnvelope({ type: 'note', summary: 'accepted', task_id: id, verdict: 'accepted' })
    assert.ok(!('error' in ok))
    assert.equal(JSON.parse(ok.body).task_id, id)
    assert.match(String((buildEnvelope({ type: 'task', summary: 's', task: order, task_id: id }) as { error: string }).error), /its own id/)
  })
  // 2026-12-03, LANE-COMMTASK: a read task its receiver will not deliver is closed by withdrawn.
  it('a sender may withdraw a task with task_id', () => {
    const id = 'm_01M8WZ3TEC5HPQCHK0RC0MXCXQ'
    const w = buildEnvelope({ type: 'note', summary: 'withdrawn', task_id: id, verdict: 'withdrawn' })
    assert.ok(!('error' in w))
    assert.equal(JSON.parse(w.body).verdict, 'withdrawn')
  })
  // 2026-12-05, approvals line's letter m_01M92Y7E3NE4G3D1AQG0PRMKP0 (5-approvals/I11): a task's
  // receiver names the Codex thread doing it. Positive control: the last case goes out.
  it('an executor goes with task_id and is a thread', () => {
    const id = 'm_01M8WZ3TEC5HPQCHK0RC0MXCXQ'
    const codex = 'thread:01a244bd-93db-75d0-a2f8-25048d32ebd9'
    assert.match(String((buildEnvelope({ type: 'status', summary: 's', executor: codex }) as { error: string }).error), /task_id/)
    assert.match(String((buildEnvelope({ type: 'status', summary: 's', task_id: id, executor: 'roster:3-ci' }) as { error: string }).error), /thread/)
    const ok = buildEnvelope({ type: 'status', summary: 'taken', task_id: id, executor: codex })
    assert.ok(!('error' in ok))
    assert.equal(JSON.parse(ok.body).executor, codex)
  })
  // 2026-12-03, LANE-COMMTASK, found by the work desk (m_01M8XJXNFKRA77R3TSQBCGZZ33): present() dropped
  // task_id, verdict, priority and the work order, so a work desk reading a delivery could not tell
  // which task it closed.
  it('a reader sees which task a letter is about at every detail, and the work order when whole', () => {
    const id = 'm_01M8WZ3TEC5HPQCHK0RC0MXCXQ'
    const d = buildEnvelope({ type: 'deliver', summary: 'done', task_id: id })
    assert.ok(!('error' in d))
    for (const detail of ['auto', 'summary', 'full'] as const) {
      assert.equal(present({ message_id: 'm_2', kind: 'handover', body: d.body }, detail).task_id, id, detail)
    }
    const v = buildEnvelope({ type: 'note', summary: 'raise', task_id: id, priority: 'urgent' })
    assert.ok(!('error' in v))
    assert.equal(present({ message_id: 'm_3', kind: 'note', body: v.body }, 'summary').priority, 'urgent')
    const t = buildEnvelope({ type: 'task', summary: 'gate tests', task: order })
    assert.ok(!('error' in t))
    assert.deepEqual(present({ message_id: 'm_4', kind: 'handover', body: t.body }, 'auto').task, order)
    assert.equal(present({ message_id: 'm_4', kind: 'handover', body: t.body }, 'summary').task, undefined)
  })
})
