import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Change } from '../changes'
import { differs, formsAfter, lastOf, puttingBack, sayingRight } from '../changes'
import { hostWith } from '../agents/calls'
import { start } from '../host'
import { type PageHost, startPage } from '../page'
import { pluginsText } from '../plugins'
import { type Scope, scopeAddress, scopeOf } from '../scope'
import { ScopePage } from '../ScopePage'
import { widgetsOf } from '../scopeWidgets'
import { SAMPLE } from '../sample/system'
import { asked } from '../sample/numbers'
import type { Answer } from '../reading'
import type { Data } from '../widget'

/*
 * m_01M9GD1T3G, m_01M9GN49EC (2026-12-10): what is plugged in, on one page, and a person's two words on what a call did.
 */
const NOW = Date.parse('2026-12-10T12:00:00Z')
const form = (name: string) => ({ id: 'waits', name, class: 'history' as const, domain: 'ferries', ask: ['How long is the queue'], answers: 'How long the queue is', reading: 'queue' })
const PUT: Change = { n: 1, at: '2026-12-10T11:00:00Z', by: 'ann', words: 'show the queue', did: 'put in', id: 'waits', before: null, after: form('The queue'), checks: [] }
const RENAMED: Change = { ...PUT, n: 2, by: 'bob', words: 'a better name', did: 'change', before: form('The queue'), after: form('The wait') }
const data = (): Data => ({ now: NOW, people: new Map([['bob', { name: 'Bob', domain: null, heard: null }]]), readings: new Map(['boats', 'departures', 'repairs', 'wind', 'queue'].map(id => [id, { ok: true as const, answer: asked(id, NOW) as Answer }])) })
const stand = (changes: readonly Change[]) => start(hostWith(SAMPLE, formsAfter(changes)))
const at = (a: string) => scopeOf(a) as Scope

beforeEach(() => { vi.stubGlobal('scrollTo', () => undefined) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); start(SAMPLE); window.location.hash = '' })

describe('the changes', () => {
  it('what a person says is right changes nothing, and is said once', () => {
    const right = sayingRight([PUT, RENAMED], 2, { by: 'me' })!, all = [PUT, RENAMED, right]
    expect([right.did, right.of, right.n]).toEqual(['right', 2, 3])
    expect([sayingRight(all, 2, { by: 'me' }), lastOf(all, 'waits'), formsAfter(all)]).toEqual([null, 2, formsAfter([PUT, RENAMED])])
  })
  it('the last is put back, and not one that something was changed after', () => {
    expect(puttingBack([PUT, RENAMED], 1, { by: 'me' })).toContain('changed since, by change 2')
    expect(puttingBack([PUT, RENAMED], 2, { by: 'me' })).toMatchObject({ n: 3, did: 'put back', of: 2, after: form('The queue') })
    expect(differs(RENAMED)).toEqual([{ field: 'name', was: 'The queue', is: 'The wait' }])
  })
})

describe('its address', () => {
  it('opens the page, one of its tabs or a passport, and is said the same', () => {
    for (const a of ['#lobby?settings=plugins', '#lobby?settings=plugins&tab=themes', '#lobby?settings=plugins&w=berths']) expect(scopeAddress(at(a))).toBe(a)
    expect(at('#lobby?settings=plugins&tab=odd').plugs).toEqual({ tab: 'widgets' })
  })
})

describe('the page', () => {
  function open(address: string, changes: readonly Change[] = [], put: ReturnType<NonNullable<PageHost['usePlugs']>>['put'] = async () => null, told: NonNullable<ReturnType<NonNullable<PageHost['usePlugs']>>['told']> = {}) {
    stand(changes)
    startPage({ useData: () => ({ data: data(), readers: null, at: null, refresh: () => undefined }), usePlugs: () => ({ changes, put, told }), Head: () => null } as unknown as PageHost)
    window.location.hash = address
    return render(<ScopePage scope={at(address)} />)
  }
  it('is a row a domain and a column a class; an empty place is a free one; and each widget says whether it counts', () => {
    open('#lobby?settings=plugins', [PUT])
    const row = (d: string) => document.querySelector(`[data-row=${d}]`)!
    expect([...row('docks').querySelectorAll('.pl-chip')].map(x => [x.textContent, x.getAttribute('data-state')])).toEqual([['Berths, on and counted', 'counted'], ['The wind, on and counted', 'counted'], ['Repairs, on and counted', 'counted']])
    expect([...row('ferries').querySelectorAll('.pl-chip')].map(x => x.getAttribute('data-state'))).toEqual(['counted', 'shown'])
    expect(row('ferries').querySelectorAll('.pl-sock')).toHaveLength(3)
    expect(screen.getByText('The queue', { selector: '.pl-chip span' }).closest('a')!.title).toContain('It does not say')
    // No form and no switch: it is for looking.
    expect(document.querySelector('form, input, select, textarea, [role=switch]')).toBeNull()
  })
  it('a widget opens its passport: what it is, its checks, and who last changed it with what was and is', () => {
    open('#lobby?settings=plugins&w=waits', [PUT, RENAMED])
    const pass = within(screen.getByTestId('pl-passport'))
    expect(pass.getByRole('heading', { level: 2 }).textContent).toBe('The wait')
    for (const x of [/Changed by Bob, 60 min ago|Changed by Bob, 1 hour ago/, 'a better name', 'Ferries', 'queue']) expect(pass.getAllByText(x).length).toBeGreaterThan(0)
    expect(screen.getByTestId('pl-last').querySelector('.pl-was')!.textContent).toBe('nameThe queueThe wait')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(window.location.hash).toBe('#lobby?settings=plugins')
  })
  it('says where else it is met, each looked into, and what was not found out as not known', () => {
    const said = () => [...screen.getByTestId('pl-brings').querySelectorAll('li')].map(x => [x.getAttribute('data-yes'), x.textContent])
    open('#lobby?settings=plugins&w=waits', [PUT], undefined, { skill: new Set(['berths']), hook: 'No session here has the hook yet' })
    expect(said()).toEqual([
      ['true', expect.stringContaining('Page')], ['true', expect.stringContaining('Words')], ['true', expect.stringMatching(/MCP“.+” leads an agent to it/)],
      ['false', expect.stringContaining('It does not name it, as a call put it in')], ['false', '!No: HookNo session here has the hook yet'],
    ])
    cleanup(); open('#lobby?settings=plugins&w=berths', [], undefined, { skill: new Set(['berths']), hook: 'No session here has the hook yet' })
    expect(said().slice(3).map(x => x[0])).toEqual(['true', 'false'])
    cleanup(); open('#lobby?settings=plugins&w=berths')
    expect(said().slice(3)).toEqual([['null', expect.stringContaining('Not known')], ['null', expect.stringContaining('Not known')]])
  })
  it('Right and Put back keep what they say; one that is not kept says why', async () => {
    const kept: Change[] = []
    open('#lobby?settings=plugins&w=waits', [PUT, RENAMED], async c => { kept.push(c); return kept.length > 1 ? 'the platform did not answer' : null })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Right' })) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Put back' })) })
    expect(kept.map(c => [c.did, c.of])).toEqual([['right', 2], ['put back', 2]])
    expect(screen.getByRole('alert').textContent).toContain('the platform did not answer')
  })
  it('a widget that no call changed has neither, and one taken out still has its passport', () => {
    open('#lobby?settings=plugins&w=berths')
    expect(screen.queryByTestId('pl-last')).toBeNull()
    cleanup(); open('#lobby?settings=plugins&w=waits', [PUT, { ...PUT, n: 2, did: 'take out', before: form('The queue'), after: null }])
    expect(screen.getByTestId('pl-passport').textContent).toContain('Taken out')
  })
  it('an agent reads the same', () => {
    stand([PUT, RENAMED])
    const said = (a: string) => pluginsText(widgetsOf(data()), data(), [PUT, RENAMED], at(a))
    expect(said('#lobby?settings=plugins')).toMatch(/5 widgets plugged in[^]*Docks: Now Berths \[berths\], The wind \[wind\] \| Debt Repairs \[repairs\][^]*Not counted:\n- The wait: [^]*no person has said a word of it yet:\n- change 2, The wait: Changed by Bob/)
    expect(said('#lobby?settings=plugins&w=waits')).toMatch(/^The wait\. Bob says: “How long the queue is”[^]*Asked in these words: “a better name”\nname: was The queue; is The wait/)
    expect(said('#lobby?settings=plugins&w=gone')).toBe('No widget is called gone.')
  })
})
