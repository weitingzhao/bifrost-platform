import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), engine: vi.fn() }))
vi.mock('@/api/client', async orig => ({ ...(await orig<typeof import('@/api/client')>()), authedFetch: mocks.fetch }))
vi.mock('@/api/serverContact', () => ({ serverFetch: (...a: unknown[]) => mocks.engine(...a) }))
import { setEngineLiveSnapshot } from '@/api/engineGroupRead'
import { COORDINATOR_WINDOW, coordinatorThreadOf, fetchCoordinatorNote, latestNote, liftControl, parseAttemptActions, parseChiefThread, setGlobalStop } from '../agentRuntimeBus'

beforeEach(() => {
  mocks.fetch.mockReset(); mocks.fetch.mockResolvedValue(new Response('{}')); mocks.engine.mockReset()
  setEngineLiveSnapshot({ routes: [], listed: { agents: ['thread-messages'] } })
})
// 2026-12-05, 10-cockpit/I92 (ZONE-2): the coordinator's note is read only through the engine (agents · thread-messages).
const envelope = (data: unknown, evidence: unknown[] = []) => new Response(JSON.stringify({ version: 1, model: 'agents', capturedAt: 'x', provenance: 'live', evidence, data }), { headers: { 'content-type': 'application/json' } })
const COORDINATOR_THREAD = 'thread:local_coordinator'

describe('runtime bus', () => {
  it('parses result exit codes and safely defaults malformed fields', () => {
    expect(parseAttemptActions({ attempt_id: 'a_1', actions: [{ id: '1-0', kind: 'result', target: 'go test ./...', at: '2026-10-18T07:20:01.123Z', code: 2, truncated: true }], next: '1-0' }))
      .toMatchObject({ next: '1-0', actions: [{ code: 2, truncated: true }] })
    expect(parseAttemptActions({ actions: [null, { code: '2' }] }).actions[0].code).toBeUndefined()
    expect(parseChiefThread(null)).toEqual({ actor: '', with: '', messages: [] })
  })
  it('parses both message directions, optional task and acknowledgement fields', () => {
    const parsed = parseChiefThread({ actor: 'owner', with: 'seat:chief_of_staff', messages: [
      { message_id: 'm_1', from: 'owner', to: 'seat:chief_of_staff', kind: 'ask', body: 'Question', created_at: '2026-10-18T07:20:01.123Z', acked_at: '2026-10-18T07:21:01.123Z' },
      { message_id: 'm_2', from: 'seat:chief_of_staff', to: 'owner', kind: 'answer', body: 'Answer', created_at: '2026-10-18T07:22:01.123Z', task_id: 't_1' },
    ] })
    expect(parsed.messages[0]).toMatchObject({ body: 'Question', acked_at: '2026-10-18T07:21:01.123Z' })
    expect(parsed.messages[1]).toMatchObject({ body: 'Answer', acked_at: '', task_id: 't_1' })
  })
  it('sends fresh stop keys and lifts the selected control', async () => {
    mocks.fetch.mockImplementation(async () => new Response('{}'))
    await setGlobalStop('why'); await setGlobalStop('why'); await liftControl('c_1')
    const bodies = mocks.fetch.mock.calls.slice(0, 2).map(c => JSON.parse(c[2].body))
    expect(bodies[0]).toMatchObject({ scope: 'global', kind: 'stop', reason: 'why' })
    expect(bodies[0].idempotency_key).not.toBe(bodies[1].idempotency_key)
    expect(mocks.fetch.mock.calls[2]).toMatchObject(['Control', '/api/v1/agentrt/controls/c_1', { method: 'DELETE' }, expect.any(Function)])
  })
  it('reads the coordinating thread\'s latest note, not its other kinds or the Owner\'s messages', async () => {
    const at = (m: number) => `2026-10-19T12:0${m}:00Z`
    const thread = { actor: 'owner', with: COORDINATOR_THREAD, messages: [
      { message_id: 'm_1', from: COORDINATOR_THREAD, to: 'owner', kind: 'note', body: 'Doing G6', created_at: at(1) },
      { message_id: 'm_2', from: COORDINATOR_THREAD, to: 'owner', kind: 'note', body: 'Doing G8\nNext: G3', created_at: at(2) },
      { message_id: 'm_3', from: COORDINATOR_THREAD, to: 'owner', kind: 'help', body: 'Stuck', created_at: at(3) },
      { message_id: 'm_4', from: 'owner', to: COORDINATOR_THREAD, kind: 'note', body: 'From the Owner', created_at: at(4) },
    ] }
    mocks.engine.mockResolvedValueOnce(envelope(thread))
    expect(await fetchCoordinatorNote(COORDINATOR_THREAD)).toEqual({ note: { body: 'Doing G8\nNext: G3', at: at(2) }, full: false })
    expect(mocks.engine.mock.calls[0][0]).toBe(`/engine/v1/agents?${new URLSearchParams({ read: 'thread-messages', with: COORDINATOR_THREAD, limit: String(COORDINATOR_WINDOW) })}`)
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(latestNote(parseChiefThread({ messages: [thread.messages[2]] }), COORDINATOR_THREAD)).toBeNull()
  })
  // 2026-12-01 audit: the coordinator's session was written into the console and went stale when it moved.
  it('finds the coordinator in the seat roster, and none when the roster names none or the seat ended', () => {
    const plan = { seat: '1-plan', thread: 'thread:local_x', kind: 'owner', reports_to: 'top' }
    expect(coordinatorThreadOf([{ seat: 'top', thread: 'local_abc', kind: 'owner' }, plan])).toBe('thread:local_abc')
    expect(coordinatorThreadOf([{ seat: 'top', thread: 'thread:local_abc', kind: 'owner', ended: '2026-12-01' }, plan])).toBeNull()
    expect(coordinatorThreadOf([{ seat: '1-plan', thread: 'thread:local_x' }])).toBeNull()
    expect(coordinatorThreadOf(undefined)).toBeNull()
  })
  // 2026-12-06, S16 (LANE-NO-HARDCODE): the coordinator is the roster's top, not a seat id in the console. Positive
  // case: whichever seat the others report to; negative control: two tops, or no reports_to served, name nobody.
  it('reads the coordinator as the seat the others report to, whatever its id', () => {
    const lead = (to: string) => ({ seat: `s-${to}`, thread: 'thread:local_s', kind: 'owner', reports_to: to })
    expect(coordinatorThreadOf([{ seat: 'renamed-lead', thread: 'local_new', kind: 'owner' }, lead('renamed-lead')])).toBe('thread:local_new')
    expect(coordinatorThreadOf([{ seat: 'a', thread: 'local_a', kind: 'owner' }, { seat: 'b', thread: 'local_b', kind: 'owner' }, lead('a'), lead('b')])).toBeNull()
    expect(coordinatorThreadOf([{ seat: 'a', thread: 'local_a', kind: 'owner' }, { seat: 'b', thread: 'local_b', kind: 'owner' }])).toBeNull()
  })
  it('says the window was full when no note is among the latest messages (review 350 A4)', async () => {
    const messages = Array.from({ length: COORDINATOR_WINDOW }, (_, i) => ({ message_id: `m_${i}`, from: COORDINATOR_THREAD, to: 'owner', kind: 'help', body: 'x', created_at: '2026-10-19T12:00:00Z' }))
    mocks.engine.mockResolvedValueOnce(envelope({ actor: 'owner', with: COORDINATOR_THREAD, messages }))
    expect(await fetchCoordinatorNote(COORDINATOR_THREAD)).toEqual({ note: null, full: true })
  })
  it('refuses a conversation read as a seat, and a note to anyone but the Owner (review 350 A5)', async () => {
    const toSeat = { message_id: 'm_1', from: COORDINATOR_THREAD, to: 'seat:chief_of_staff', kind: 'note', body: 'For the chief of staff', created_at: '2026-10-19T12:00:00Z' }
    mocks.engine.mockResolvedValueOnce(envelope({ actor: 'seat:chief_of_staff', with: COORDINATOR_THREAD, messages: [toSeat] }))
    await expect(fetchCoordinatorNote(COORDINATOR_THREAD)).rejects.toThrow('Connect with the Owner token to read the coordinator’s notes.')
    expect(latestNote(parseChiefThread({ actor: 'owner', messages: [toSeat] }), COORDINATOR_THREAD)).toBeNull()
  })
  // 2026-12-05, 10-cockpit/I92 (ZONE-2): a refused read comes back as the engine's reason (was the platform route's
  // status turned into the Owner-token words, only where no engine ran).
  it.each([400, 401, 403])('fails with the engine reason when the coordinator note is refused with HTTP %s', async status => {
    mocks.engine.mockResolvedValueOnce(envelope(null, [{ source: '/api/v1/agentrt/messages/thread', outcome: 'error', receivedAt: 'x', status, detail: `sign in to read (HTTP ${status})` }]))
    await expect(fetchCoordinatorNote(COORDINATOR_THREAD)).rejects.toThrow(`thread-messages (engine): sign in to read (HTTP ${status})`)
  })
  it('fails as not served where the engine does not list the read, asking no platform route', async () => {
    setEngineLiveSnapshot(null)
    await expect(fetchCoordinatorNote(COORDINATOR_THREAD)).rejects.toThrow('thread-messages (engine): not served by the engine')
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(mocks.engine).not.toHaveBeenCalled()
  })
  it('shows the server error message', async () => {
    mocks.fetch.mockImplementationOnce(async (prefix, _path, _init, errorParser) => { throw await errorParser(prefix, new Response('{"error":"failed","message":"Try again later"}', { status: 500 })) })
    await expect(setGlobalStop('why')).rejects.toThrow('Try again later')
  })
})
