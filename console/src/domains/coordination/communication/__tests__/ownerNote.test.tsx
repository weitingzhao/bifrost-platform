// 2026-12-05，10-cockpit/I3 第 5 步（LANE-UITALK）新功能，先红后绿：Agents 页上 Owner 给一条线写一句 note。写的是信，不是批准；
// 只有宿主传了 onNote（admin 登录）才有写信框，历史时刻不写。发信走 coordination 的 POST /api/v1/agentrt/messages。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AgentWorld, exchangesOf, type CommunicationFact } from '@bifrost/ui/communication'
import { noteAddressable, postOwnerNote } from '@/api/agentMessages'
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const ev = (id: string, at: string) => ({ id, source: 'agentrt/events', at })
const facts: CommunicationFact[] = [
  { id: 's1', communication: 'm_1', channel: 'message', stage: 'sent', from: 'thread:a', to: 'thread:b', label: 'note', evidence: ev('1', '2026-11-23T21:00:00Z') },
]
const snapshot = { version: 1 as const, coverage: { state: 'ready' as const, note: '', truncated: false, updatedAt: '2026-11-23T22:00:00Z' },
  members: [{ id: 'thread:a', label: 'Alice', memberships: [] }, { id: 'thread:b', label: 'Bob', memberships: [], mailbox: 'not registered' as const }], exchanges: exchangesOf(facts) }
const world = (props: Partial<Parameters<typeof AgentWorld>[0]>) => render(<AgentWorld snapshot={snapshot} stationImage="" cityHref="#city" consoleHref="#console" {...props} />)
const openMember = (name: string) => { fireEvent.click(screen.getAllByRole('button', { name })[0]) }

it('shows no note box when the host gives no onNote (not signed in as admin)', () => {
  world({})
  openMember('Alice')
  expect(screen.queryByRole('region', { name: 'Write to Alice' })).toBeNull()
})

it('sends the typed note to the member and says the message id', async () => {
  const onNote = vi.fn().mockResolvedValue({ ok: true, messageId: 'm_new' })
  world({ onNote })
  openMember('Alice')
  fireEvent.change(screen.getByRole('textbox', { name: 'Note to Alice' }), { target: { value: '  please check STG  ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send note' }))
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('m_new'))
  expect(onNote).toHaveBeenCalledWith('thread:a', 'please check STG')
  expect(screen.getByRole('button', { name: 'Sent' })).toHaveProperty('disabled', true)
})

it('says why a note was not sent, never as sent', async () => {
  world({ onNote: vi.fn().mockResolvedValue({ ok: false, reason: 'send: HTTP 403' }) })
  openMember('Alice')
  fireEvent.change(screen.getByRole('textbox', { name: 'Note to Alice' }), { target: { value: 'hi' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send note' }))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Not sent: send: HTTP 403'))
})

it('offers no box for a member whose mailbox is not registered, and none at a past time', () => {
  const onNote = vi.fn()
  world({ onNote })
  openMember('Bob')
  const bob = screen.getByRole('region', { name: 'Write to Bob' })
  expect(bob.textContent).toContain('No registered mailbox')
  expect(within(bob).queryByRole('textbox')).toBeNull()
  cleanup()
  world({ onNote, through: '2026-11-23T21:30:00Z' })
  openMember('Alice')
  expect(screen.queryByRole('region', { name: 'Write to Alice' })).toBeNull()
})

it('posts a note as the mailbox route takes it, and refuses an actor with no mailbox address', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ message_id: 'm_x', from: 'owner', to: 'thread:a' }), { status: 200 }))
  vi.stubGlobal('fetch', fetch)
  expect(await postOwnerNote('thread:a', 'hi', 'tok')).toEqual({ ok: true, messageId: 'm_x' })
  const [url, init] = fetch.mock.calls[0]
  expect(String(url)).toContain('/api/v1/agentrt/messages')
  expect(JSON.parse(init.body)).toEqual({ to: 'thread:a', kind: 'note', body: 'hi' })
  expect(noteAddressable('owner')).toBe(false)
  expect(await postOwnerNote('controller', 'hi', 'tok')).toMatchObject({ ok: false })
  expect(fetch).toHaveBeenCalledTimes(1)
})
