// The letters read on Agents (LANE-UITALK, form agreed 2026-12-02): a letter's masked text, who is waiting on whom
// (asks to the Owner first) and the letters by line and by thread, all from the platform's letters read
// (agentrt/letters, d160117c); the page never measures a wait or decides an answer itself.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AgentWorld, exchangesOf, letterHeadline, threadsOf, waitText, waitingOn, withLetters, type CommunicationFact, type LetterRow } from '@bifrost/ui/communication'
afterEach(cleanup)
const ev=(id:string,at:string)=>({id,source:'agentrt/events',at})
const facts:CommunicationFact[]=[{id:'s1',communication:'m_ask',channel:'message',stage:'sent',from:'thread:a',to:'thread:b',label:'ask',evidence:ev('1','2026-12-02T20:00:00Z')}]
const base={version:1 as const,coverage:{state:'ready' as const,note:'',truncated:false,updatedAt:'2026-12-02T23:00:00Z'},
  members:[{id:'thread:a',label:'Alice',memberships:[]},{id:'thread:b',label:'Bob',memberships:[]},{id:'thread:c',label:'Cara',memberships:[]}],exchanges:exchangesOf(facts)}
const row=(id:string,from:string,to:string,kind:string,at:string,more:Partial<LetterRow>={}):LetterRow=>({message_id:id,from,to,kind,at,text:'text of '+id,read_at:null,answered_at:null,waited_seconds:null,...more})
const LETTERS:LetterRow[]=[
  row('m_ask','thread:a','thread:b','ask','2026-12-02T20:00:00Z',{summary:'Which rule applies?',waited_seconds:10800,about:['rule']}),
  row('m_owner','thread:c','owner','ask','2026-12-02T22:00:00Z',{type:'decide',summary:'Approve the sampling',waited_seconds:3600}),
  row('m_done','thread:b','thread:c','ask','2026-12-02T18:00:00Z',{summary:'Pinned?',waited_seconds:600,answered_at:'2026-12-02T18:10:00Z'}),
  row('m_reply','thread:c','thread:b','answer','2026-12-02T18:10:00Z',{reply_to:'m_done',summary:'Yes'}),
  row('m_long','thread:b','thread:a','note','2026-12-02T21:00:00Z',{type:'deliver',summary:'Handover',about:['rule'],redacted:true,text:Array.from({length:20},(_,i)=>'line '+(i+1)).join('\n')+'\ntoken [redacted: bearer]'}),
  row('m_decide','thread:a','thread:c','note','2026-12-02T21:30:00Z',{type:'decide',summary:'Pick one'}),
]
const read={letters:LETTERS,read_at:'2026-12-02T23:00:00Z',note:'masked'}
const snapshot=withLetters(base,read,{since:'2026-11-25T23:00:00Z'})
const world=(props:Partial<Parameters<typeof AgentWorld>[0]>={})=>render(<AgentWorld snapshot={snapshot} stationImage="" cityHref="#city" consoleHref="#console" {...props}/>)

it('lays the letters read over the ledger window: a known letter gains its text and wait, an unknown one joins as sent', () => {
  const ask=snapshot.exchanges.find(x=>x.id==='m_ask')!
  expect(ask.stages.sent?.[0].source).toBe('agentrt/events')
  expect([ask.text,ask.waitedSeconds,ask.answeredAt,ask.kind]).toEqual(['text of m_ask',10800,null,'ask'])
  const owner=snapshot.exchanges.find(x=>x.id==='m_owner')!
  expect(owner.stages.sent?.[0]).toMatchObject({source:'agentrt/letters',at:'2026-12-02T22:00:00Z'})
  expect(snapshot.letters).toMatchObject({state:'ready',readAt:'2026-12-02T23:00:00Z',limit:500,count:6})
})

it('puts the asks to the Owner first, then the longest waiting, and leaves answered asks out', () => {
  const w=waitingOn(snapshot.exchanges)
  expect(w.toOwner.map(x=>x.id)).toEqual(['m_owner'])
  expect(w.others.map(x=>x.id)).toEqual(['m_ask'])
  expect([waitText(600),waitText(11520),waitText(180000)]).toEqual(['10 min','3 h 12 min','2 d 2 h'])
})

it('says at a glance who is waiting, and lists the Owner\'s asks first with the read\'s own waits', () => {
  world()
  fireEvent.click(screen.getByRole('button',{name:'1 waiting on you · 2 open asks'}))
  const list=screen.getByRole('region',{name:'Who is waiting on whom'})
  const rows=within(list).getAllByRole('button').map(b=>b.textContent)
  expect(rows[0]).toBe('Waiting on you · Cara · 1 hdecide · Approve the sampling')
  expect(rows[1]).toBe('Alice → Bob · 3 hask · Which rule applies?')
  expect(list.textContent).toContain('Letters from the last 7 days')
  expect(list.textContent).toContain('at most 500')
})

it('opens a letter with its masked text, its first 12 lines, and the rest on demand', () => {
  world({selectedId:'message:m_long'})
  fireEvent.click(screen.getByRole('button',{name:'Bob → Alice'}))
  const letter=screen.getByRole('region',{name:'Letter'})
  expect(letter.textContent).toContain('note · deliver')
  expect(letter.textContent).toContain('Some text was masked before it reached this page.')
  expect(letter.querySelector('pre')?.textContent?.split('\n')).toHaveLength(12)
  fireEvent.click(within(letter).getByRole('button',{name:'Show full letter'}))
  expect(letter.querySelector('pre')?.textContent).toContain('token [redacted: bearer]')
})

it('writes Waiting not measured for a decide the read gave no wait, and never shows a summary as the body', () => {
  world({selectedId:'message:m_decide'})
  fireEvent.click(screen.getByRole('button',{name:'Alice → Cara'}))
  expect(screen.getByRole('region',{name:'Letter'}).textContent).toContain('Waiting not measured')
  // A failed read: no text, no wait, said so.
  cleanup()
  const failed=withLetters(base,undefined,{error:new Error('403 forbidden')})
  render(<AgentWorld snapshot={failed} stationImage="" cityHref="#city" consoleHref="#console" selectedId="message:m_ask"/>)
  expect(screen.getByRole('button',{name:'Waiting not measured'})).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:'Alice → Bob'}))
  expect(screen.getByRole('region',{name:'Letter'}).textContent).toBe('Body not available: the letters read failed.')
})

it('groups letters by thread only as the read links them: the first topic, else the reply_to chain', () => {
  const t=threadsOf(snapshot.exchanges)
  const keyed=Object.fromEntries(t.map(g=>[g.key,g.letters.map(x=>x.id)]))
  expect(keyed['about:rule']).toEqual(['m_ask','m_long'])
  expect(keyed['letter:m_done']).toEqual(['m_done','m_reply'])
  expect(t.find(g=>g.key==='letter:m_done')?.answered).toBe(true)
  expect(t.find(g=>g.key==='about:rule')?.open?.id).toBe('m_ask')
  world()
  fireEvent.click(screen.getByRole('button',{name:'By thread'}))
  const threads=screen.getByLabelText('Letters by thread')
  expect(threads.textContent).toContain('Open: waiting on Bob · 3 h')
  expect(threads.textContent).toContain('Answered')
  fireEvent.click(screen.getByRole('button',{name:'By line'}))
  expect(screen.getByText(/Choose a person/)).toBeTruthy()
})

// 2026-12-05, 10-cockpit/I92 (ZONE-2): where the engine does not list letters they were read from the platform; now
// the read fails as not served and the platform is not asked.
it('reads the letters through the engine where it lists them, else fails as not served, for the read\'s whole window', async () => {
  vi.resetModules()
  const readEngine=vi.fn(async()=>({reached:true,data:read,evidence:[]}))
  const viewerRead=vi.fn(async()=>new Response(JSON.stringify(read)))
  vi.doMock('@/api/engine',async(orig)=>({...(await orig<typeof import('@/api/engine')>()),readEngine}))
  vi.doMock('@/api/approvals',async(orig)=>({...(await orig<typeof import('@/api/approvals')>()),viewerRead}))
  const m=await import('../letters')
  expect(m.engineLettersOn({routes:[],listed:{agents:['letters']}} as never)).toBe(true)
  expect(m.engineLettersOn({routes:[],listed:{agents:['seats']}} as never)).toBe(false)
  const got=await m.fetchLetters(true,'2026-11-25T23:00:00Z')
  expect(readEngine).toHaveBeenCalledWith('/engine/v1/agents',{query:{read:'letters',since:'2026-11-25T23:00:00Z',limit:'500'}})
  expect(got.letters).toHaveLength(6)
  await expect(m.fetchLetters(false,'2026-11-25T23:00:00Z')).rejects.toThrow('letters (engine): not served by the engine')
  expect(readEngine).toHaveBeenCalledTimes(1)
  expect(viewerRead).not.toHaveBeenCalled()
  expect(m.lettersSince(Date.parse('2026-12-02T23:00:30Z'))).toBe('2026-11-25T23:01:00Z')
  vi.doUnmock('@/api/engine'); vi.doUnmock('@/api/approvals')
})

// STG 2026-12-02: letters relayed from the bus carry no summary, and every thread card and heading read "note".
it('names a letter without a summary by the first line of its masked body, else by its type', () => {
  expect(letterHeadline({text:'\n  bus: ci.run.finished land-x\nDetail: y',label:'note'})).toBe('bus: ci.run.finished land-x')
  expect(letterHeadline({summary:'Handover',text:'body',label:'note'})).toBe('Handover')
  expect(letterHeadline({label:'note'})).toBe('note')
  expect(letterHeadline({text:'x'.repeat(200),label:'note'})).toHaveLength(120)
  const relay=withLetters(base,{letters:[row('m_bus','thread:a','thread:b','note','2026-12-02T22:30:00Z',{text:'bus: ci.run.finished land-x\nDetail: y'})],read_at:'2026-12-02T23:00:00Z'},{since:'2026-11-25T23:00:00Z'})
  render(<AgentWorld snapshot={relay} stationImage="" cityHref="#city" consoleHref="#console"/>)
  fireEvent.click(screen.getByRole('button',{name:'By thread'}))
  const card=screen.getByLabelText('Letters by thread').querySelector('.agent-thread-card')!
  expect(card.querySelector('strong')?.textContent).toBe('bus: ci.run.finished land-x')
  expect(card.getAttribute('title')).toBe('bus: ci.run.finished land-x')
})

// Origin: 2026-12-03 STG Crew page showed "Letters could not be read (engine): HTTP 422": the since was fixed at page
// load and kept in the query key, so a refetch more than a minute later asked for more than a week back, which the
// platform refuses. The query's key names no since, and each read takes a since inside the week at that moment.
it('lettersQuery keeps since out of the key and takes a fresh one at each read', async () => {
  const readEngine=vi.fn(async()=>({reached:true,data:{letters:[],read_at:'x'},evidence:[]}))
  vi.resetModules()
  vi.doMock('@/api/engine',async(orig)=>({...(await orig<typeof import('@/api/engine')>()),readEngine}))
  const m=await import('../letters')
  let now=Date.parse('2026-12-03T15:00:00Z')
  const q=m.lettersQuery(true,()=>now)
  expect(JSON.stringify(q.queryKey)).not.toContain('since')
  await q.queryFn({})
  now+=3600_000
  await q.queryFn({})
  const sinces=readEngine.mock.calls.map(c=>(c as unknown as [string,{query:{since:string}}])[1].query.since)
  expect(sinces).toEqual(['2026-11-26T15:01:00Z','2026-11-26T16:01:00Z'])
  for (const [i,s] of sinces.entries()) expect(Date.parse(s)).toBeGreaterThanOrEqual([Date.parse('2026-12-03T15:00:00Z'),now][i]-7*86400_000)
  vi.doUnmock('@/api/engine')
})
