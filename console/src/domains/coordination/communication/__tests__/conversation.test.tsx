// 事故 2026-11-24, on a phone: coming from Signals pinned at 21:12, Agents headlined
// "Requested communication message:m_01M85… is not in the loaded evidence", drew one person and no line, and its
// timeline cards led with "Inbox delivery" / "Sent". It could not say who was talking to whom (箭10 asked for the fix).
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AgentWorld, exchangesOf, type CommunicationFact } from '@bifrost/ui/communication'
afterEach(cleanup)
const ev=(id:string,at:string)=>({id,source:'agentrt/events',at})
const facts: CommunicationFact[] = [
  { id:'s1', communication:'m_early', channel:'message', stage:'sent', from:'thread:a', to:'thread:b', label:'note', evidence:ev('1','2026-11-23T21:00:00Z') },
  { id:'s2', communication:'m_late', channel:'message', stage:'sent', from:'thread:a', to:'thread:b', label:'ask', evidence:ev('2','2026-11-23T21:40:00Z') },
  { id:'s3', communication:'m_nobody', channel:'message', stage:'sent', from:'thread:a', label:'note', evidence:ev('3','2026-11-23T21:05:00Z') },
]
const snapshot={version:1 as const,coverage:{state:'ready' as const,note:'',truncated:false,updatedAt:'2026-11-23T22:00:00Z'},
  members:[{id:'thread:a',label:'Alice',memberships:[]},{id:'thread:b',label:'Bob',memberships:[]}],exchanges:exchangesOf(facts)}
const world=(props:Partial<Parameters<typeof AgentWorld>[0]>)=>render(<AgentWorld snapshot={snapshot} stationImage="" cityHref="#city" consoleHref="#console" {...props}/>)

it('says in plain words that the requested letter comes after the pinned time, and jumps there', () => {
  const onThrough=vi.fn()
  const {container}=world({selectedId:'message:m_late',through:'2026-11-23T21:12:00Z',onThrough})
  expect(screen.getByRole('status').textContent).toBe('This letter was sent after the time you are looking at')
  // No internal id as the headline.
  expect(container.querySelector('.agent-world-caption')?.textContent).not.toContain('m_late')
  // Both parties are drawn even though the letter is not at this time yet.
  expect([...container.querySelectorAll('.agent-city-station strong')].map(e=>e.textContent)).toEqual(['Alice','Bob'])
  expect(container.querySelector('.agent-scene-links')).not.toBeNull()
  fireEvent.click(screen.getByText("Jump to this letter's time"))
  expect(onThrough).toHaveBeenCalledWith('2026-11-23T21:40:00Z')
})

it('draws an unnamed recipient as an unknown seat instead of leaving one person alone', () => {
  const {container}=world({selectedId:'message:m_nobody'})
  const seats=[...container.querySelectorAll('.agent-city-station')]
  expect(seats.map(e=>e.querySelector('strong')?.textContent)).toEqual(['Alice','Unknown recipient'])
  expect(seats[1].classList.contains('is-unknown')).toBe(true)
})

it('leads each timeline card with who wrote to whom, the delivery stage in small print', () => {
  const {container}=world({})
  const card=[...container.querySelectorAll('.agent-time-events button')].find(b=>b.querySelector('span')?.textContent==='ask')!
  expect(card.querySelector('strong')?.textContent).toBe('Alice → Bob')
  expect(card.querySelector('small')?.textContent).toBe('Sent')
})

it('says a letter older than the loaded history is out of reach, never with its id (control: no request, no message)', () => {
  const {container}=world({selectedId:'message:m_gone'})
  expect(screen.getByRole('status').textContent).toBe('This letter is older than the history loaded here')
  expect(container.querySelector('.agent-world-caption')?.textContent).not.toContain('m_gone')
  cleanup()
  world({})
  expect(screen.queryByText(/older than the history/)).toBeNull()
})

// 2026-12-02 (Agents design list item 2): every room looked the same; the stations now differ by what is recorded of each.
it('marks each station with its domain, tool and how recently the member itself did something (control: nothing recorded)', () => {
  const seat=(domain:string)=>({seat:'s',organization:'Platform',domain,role:'owner' as const})
  const members=[{id:'thread:a',label:'Alice',memberships:[seat('coordination')],tool:'claude',activity:{label:'Working',evidence:ev('w','2026-11-23T21:58:00Z')}},
    {id:'thread:b',label:'Bob',memberships:[seat('compute')],tool:'codex'}]
  const {container}=render(<AgentWorld snapshot={{...snapshot,members}} stationImage="" cityHref="#city" consoleHref="#console" selectedId="message:m_early"/>)
  const [alice,bob]=[...container.querySelectorAll('.agent-city-station')]
  expect(alice.querySelector('.agent-station-domain')?.textContent).toBe('coordination')
  expect(alice.textContent).toContain('owner · Claude Code')
  // The ledger read at 22:00; Alice reported at 21:58 and sent at 21:00 and 21:40.
  expect(alice.querySelector('.agent-station-seen')?.textContent).toBe('Seen 2 min ago')
  expect(alice.classList.contains('is-quiet')).toBe(false)
  // Bob only received letters: nothing of his own is recorded, so his room is quiet and says so.
  expect(bob.querySelector('.agent-station-seen')?.textContent).toBe('Nothing of its own recorded')
  expect(bob.classList.contains('is-quiet')).toBe(true)
})

// 2026-12-02 (Agents design review): a room shows the City landmark of its member's domain; no domain, the plain room.
it('draws the domain landmark in a member room, larger for the two that lose detail (control: no domain, no landmark)', () => {
  const seat=(domain:string)=>({seat:'s',organization:'Platform',domain,role:'owner' as const})
  const members=[{id:'thread:a',label:'Alice',memberships:[seat('audit')]},{id:'thread:b',label:'Bob',memberships:[]}]
  const landmarkOf=(d:string)=>d==='audit'?'measuring-office':undefined
  const {container}=render(<AgentWorld snapshot={{...snapshot,members}} stationImage="" cityHref="#city" consoleHref="#console" selectedId="message:m_early" landmarkOf={landmarkOf}/>)
  const [alice,bob]=[...container.querySelectorAll('.agent-city-station')]
  const mark=alice.querySelector('.agent-room-landmark')
  expect(mark?.getAttribute('data-landmark')).toBe('measuring-office')
  expect(mark?.classList.contains('is-large')).toBe(true)
  expect(bob.querySelector('.agent-room-landmark')).toBeNull()
})

// 2026-12-02 (Agents design list item 6): on a phone the directory was a 98px strip that cut names; it is now a sheet.
it('opens the people sheet from the find button, closes it when a person is picked, and names that person on the button', () => {
  const {container}=world({})
  const sheet=()=>container.querySelector('.agent-directory')!
  expect(sheet().classList.contains('is-open')).toBe(false)
  fireEvent.click(screen.getByRole('button',{name:'Find a person or department…'}))
  expect(sheet().classList.contains('is-open')).toBe(true)
  fireEvent.click(screen.getByRole('button',{name:'Bob'}))
  expect(sheet().classList.contains('is-open')).toBe(false)
  expect(container.querySelector('.agent-find')?.textContent).toBe('Bob')
  // Control: the close button shuts it without picking anyone.
  fireEvent.click(container.querySelector('.agent-find')!)
  fireEvent.click(screen.getByRole('button',{name:'Close people'}))
  expect(sheet().classList.contains('is-open')).toBe(false)
})

// 2026-12-02 (Agents design list item 4): a letter took three timeline cards (Sent, Inbox delivery, ACK) with the same title.
it('gives each letter one timeline card with its stages so far, the latest last (control: a letter only sent)', () => {
  const three=exchangesOf([...facts,
    { id:'d1', communication:'m_early', channel:'message', stage:'delivered', to:'thread:b', evidence:ev('d1','2026-11-23T21:00:05Z') },
    { id:'a1', communication:'m_early', channel:'message', stage:'acknowledged', to:'thread:b', evidence:ev('a1','2026-11-23T21:01:00Z') }])
  const {container}=render(<AgentWorld snapshot={{...snapshot,exchanges:three}} stationImage="" cityHref="#city" consoleHref="#console"/>)
  const cards=[...container.querySelectorAll('.agent-time-events button')]
  expect(cards).toHaveLength(3)
  const early=cards.find(b=>b.querySelector('.agent-time-stages b.is-latest')?.textContent==='ACK')!
  // 2026-12-02 (Agents design review): times read on the operator's clock, America/Chicago (21:01Z is 15:01 CST).
  // 2026-12-03: ui a307032b moves to a 24-hour clock while the stable ui pin still reads 3:01 PM; both pass until stable moves.
  expect(early.querySelector('time')?.textContent).toMatch(/^Nov 23, (15:01|3:01 PM) CST$/)
  expect([...early.querySelectorAll('.agent-time-stages b')].map(b=>b.textContent)).toEqual(['Sent','Inbox delivery','ACK'])
  expect(early.querySelector('.agent-time-stages b.is-latest')?.textContent).toBe('ACK')
  const late=cards.find(b=>b.querySelector('span')?.textContent==='ask')!
  expect([...late.querySelectorAll('.agent-time-stages b')].map(b=>b.textContent)).toEqual(['Sent'])
})

// 2026-12-02 (Agents design list item 1): a link to a letter out of reach left the world an empty grid ("Select a member…").
it('draws the latest letter while the requested one is out of reach, and says so (control: a found letter draws itself)', () => {
  const {container}=world({selectedId:'message:m_gone'})
  expect(screen.getByRole('status').textContent).toBe('This letter is older than the history loaded here')
  expect(container.querySelector('.agent-stand-in')?.textContent).toContain('Showing the latest meanwhile: Alice → Bob')
  expect([...container.querySelectorAll('.agent-city-station strong')].map(e=>e.textContent)).toEqual(['Alice','Bob'])
  // The request still stands: nothing is resolved in its place.
  expect(screen.getByRole('main').getAttribute('data-selection-state')).toBe('missing')
  cleanup()
  const found=world({selectedId:'message:m_early'})
  expect(found.container.querySelector('.agent-stand-in')).toBeNull()
})

// 2026-12-02 (Agents design list item 3): a session not in the roster wore its raw thread:local_… id everywhere.
it('shows a session nobody named by a short name, and every renamed member its full id in its panel', () => {
  const raw='thread:local_ff908947-49a5-4532-a3ef-8211219ec1d4'
  const s={...snapshot,members:[...snapshot.members,{id:raw,label:raw,memberships:[]}],exchanges:exchangesOf([...facts,{ id:'s9', communication:'m_raw', channel:'message', stage:'sent', from:'thread:a', to:raw, label:'note', evidence:ev('9','2026-11-23T21:55:00Z') }])}
  const {container}=render(<AgentWorld snapshot={s} stationImage="" cityHref="#city" consoleHref="#console"/>)
  expect([...container.querySelectorAll('.agent-city-station strong')].map(e=>e.textContent)).toEqual(['Alice','Session ff908947'])
  expect(container.textContent).not.toContain('thread:local_ff908947-49a5')
  fireEvent.click(screen.getByRole('button',{name:'Session ff908947'}))
  expect(container.querySelector('.agent-member-id')?.textContent).toBe(raw)
  // A named seat shows its id the same way; control: an id that is already its own name gets no second line.
  fireEvent.click(screen.getByRole('button',{name:'Alice'}))
  expect(container.querySelector('.agent-member-id')?.textContent).toBe('thread:a')
  cleanup()
  const plain=render(<AgentWorld snapshot={{...s,members:[...s.members,{id:'controller',label:'controller',memberships:[]}]}} stationImage="" cityHref="#city" consoleHref="#console"/>)
  fireEvent.click(screen.getByRole('button',{name:'controller'}))
  expect(plain.container.querySelector('.agent-member-id')).toBeNull()
})

// 2026-11-24: with the platform's letter summaries, a card says what the letter says (control: no summary → its kind).
it('puts the letter’s own line on its card when the source has one', () => {
  const withSummary={...snapshot,exchanges:exchangesOf([...facts,{ id:'s4', communication:'m_said', channel:'message', stage:'sent', from:'thread:b', to:'thread:a', label:'ask', summary:'Who owns counter.windows?', evidence:ev('4','2026-11-23T21:50:00Z') }])}
  const {container}=render(<AgentWorld snapshot={withSummary} stationImage="" cityHref="#city" consoleHref="#console"/>)
  const spans=[...container.querySelectorAll('.agent-time-events button span')].map(s=>s.textContent)
  expect(spans).toContain('Who owns counter.windows?')
  expect(spans).toContain('ask')
})

// 2026-12-01 the Owner: show each member's tool and its doorbell/mailbox. The platform keeps no time of the doorbell's
// last listen (its presence record is the same every start), so the panel says so instead of making one up.
it('shows a member’s tool, mailbox and last ACK, and says the doorbell’s listening is not recorded', () => {
  const ack = { id: 'a1', communication: 'm_early', channel: 'message' as const, stage: 'acknowledged' as const, to: 'thread:b', evidence: ev('9', '2026-11-23T21:03:00Z') }
  const s = { ...snapshot, exchanges: exchangesOf([...facts, ack]), members: [{ id: 'thread:a', label: 'Alice', memberships: [], tool: 'claude', mailbox: 'registered' as const }, { id: 'thread:b', label: 'Bob', memberships: [], tool: 'codex' }] }
  const { container } = render(<AgentWorld snapshot={s} stationImage="" cityHref="#city" consoleHref="#console" />)
  expect([...container.querySelectorAll('.agent-directory button small')].map(e => e.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Claude Code'), expect.stringContaining('Codex')]))
  fireEvent.click(screen.getByRole('button', { name: 'Bob' }))
  const panel = container.querySelector('.agent-tool-mailbox')!.textContent!
  expect(panel).toContain('Codex')
  // Control: Bob's roster row said nothing of a mailbox — not known, not "registered".
  expect(panel).toContain('Not known: not in the seat roster')
  expect(panel).not.toContain('No ACK in the loaded letters')
  expect(panel).toContain('Not recorded by the platform')
})
