// 2026-12-06，10-cockpit/I3 下一步（LANE-UITALK）新功能，先红后绿：在 Agents 页打开一条信，直接回信或转发。
// 回信发给原发信人并带 reply_to（读口据此把它串进同一线程）；转发发给选中的人，refs 带原信 id，正文附上页面上已脱敏的原文。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AgentWorld, exchangesOf, type CommunicationFact } from '@bifrost/ui/communication'
import { noteBody, postOwnerNote } from '@/api/agentMessages'
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const ID = 'm_01M93N7K0ZC3YTFFJ172C8N127'
const ev = (id: string, at: string) => ({ id, source: 'agentrt/events', at })
const facts: CommunicationFact[] = [
  { id: 's1', communication: ID, channel: 'message', stage: 'sent', from: 'thread:a', to: 'thread:b', label: 'note', summary: 'STG is green', evidence: ev('1', '2026-11-23T21:00:00Z') },
]
const snapshot = {
  version: 1 as const, coverage: { state: 'ready' as const, note: '', truncated: false, updatedAt: '2026-11-23T22:00:00Z' },
  members: [
    { id: 'thread:a', label: 'Alice', memberships: [], mailbox: 'registered' as const },
    { id: 'thread:b', label: 'Bob', memberships: [] },
    { id: 'thread:c', label: 'Carol', memberships: [], mailbox: 'registered' as const },
    { id: 'thread:d', label: 'Dan', memberships: [], mailbox: 'not registered' as const },
  ],
  exchanges: exchangesOf(facts).map(x => ({ ...x, kind: 'note', text: 'deploy done, token ***' })),
}
const world = (props: Partial<Parameters<typeof AgentWorld>[0]>) => render(<AgentWorld snapshot={snapshot} stationImage="" cityHref="#city" consoleHref="#console" selectedId={'message:' + ID} {...props} />)
const openLetter = () => { fireEvent.click(screen.getByRole('button', { name: /Inspect communication/ })) }

it('offers no reply or forward without onNote, nor at a past time', () => {
  world({})
  openLetter()
  expect(screen.queryByRole('region', { name: 'Answer this letter' })).toBeNull()
  cleanup()
  world({ onNote: vi.fn(), through: '2026-11-23T21:30:00Z' })
  openLetter()
  expect(screen.queryByRole('region', { name: 'Answer this letter' })).toBeNull()
})

it('replies to the sender with reply_to set to the letter', async () => {
  const onNote = vi.fn().mockResolvedValue({ ok: true, messageId: 'm_reply' })
  world({ onNote })
  openLetter()
  // 2026-12-06 预览里的发现：回信框和信正文同 key（信 id），React 把正文渲染了两遍；各用各的 key。
  expect(screen.getAllByRole('region', { name: 'Letter' })).toHaveLength(1)
  fireEvent.change(screen.getByRole('textbox', { name: 'Note to Alice' }), { target: { value: 'thanks' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send note' }))
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('m_reply'))
  expect(onNote).toHaveBeenCalledWith('thread:a', 'thanks', { summary: 'Re: STG is green', replyTo: ID })
  expect(screen.getByLabelText('What the letter carries').textContent).toContain('In reply to' + ID)
})

it('forwards to a chosen member with the letter id in refs and its masked text below the note', async () => {
  const onNote = vi.fn().mockResolvedValue({ ok: true, messageId: 'm_fwd' })
  world({ onNote })
  openLetter()
  fireEvent.click(screen.getByRole('button', { name: 'Forward' }))
  const options = [...screen.getByRole('combobox', { name: 'Forward to' }).querySelectorAll('option')].map(o => o.textContent)
  expect(options).toEqual(['Choose a member…', 'Alice', 'Carol']) // not the letter's recipient, not a member with no mailbox
  // 12-06 看图后补的：发之前就看得到会带上原信标题和编号，以及附上的原文。
  const carries = screen.getByLabelText('What the letter carries')
  expect(carries.textContent).toContain('Fwd: STG is green')
  expect(carries.textContent).toContain(ID)
  expect(carries.textContent).toContain('22 characters')
  fireEvent.change(screen.getByRole('combobox', { name: 'Forward to' }), { target: { value: 'thread:c' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Note to Carol' }), { target: { value: 'FYI' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send note' }))
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('m_fwd'))
  const [to, text, link] = onNote.mock.calls[0]
  expect(to).toBe('thread:c')
  expect(text).toBe('FYI\n\n--- Forwarded letter ' + ID + ' “STG is green” · Alice → Bob ---\ndeploy done, token ***')
  expect(link).toEqual({ summary: 'Fwd: STG is green', refs: [ID] })
})

it('sends a linked note as the v1 envelope and a plain note as plain text', async () => {
  expect(noteBody('hi')).toBe('hi')
  expect(JSON.parse(noteBody('thanks', { summary: 'Re: x', replyTo: ID }))).toEqual({ v: 1, type: 'note', summary: 'Re: x', text: 'thanks', reply_to: ID })
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ message_id: 'm_x' }), { status: 200 }))
  vi.stubGlobal('fetch', fetch)
  expect(await postOwnerNote('thread:c', 'FYI', 'tok', { summary: 'Fwd: x', refs: [ID] })).toEqual({ ok: true, messageId: 'm_x' })
  const sent = JSON.parse(fetch.mock.calls[0][1].body)
  expect(sent.kind).toBe('note')
  expect(JSON.parse(sent.body)).toEqual({ v: 1, type: 'note', summary: 'Fwd: x', text: 'FYI', refs: [ID] })
})

it('says who the mailbox records as the writer when the host names it', () => {
  // 12-06 看图后补的：说明里写清发信人是谁（admin 登录记成 owner），并保留「是信，不是批准」。
  world({ onNote: vi.fn(), noteSender: 'the Owner (your admin sign-in); the platform records the letter as from owner' })
  openLetter()
  const help = screen.getByText(/A note is a letter, not an approval/)
  expect(help.textContent).toContain('Sent as the Owner (your admin sign-in); the platform records the letter as from owner.')
})
