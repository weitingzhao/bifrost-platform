import { expect, it } from 'vitest'
import { byKind, fromMap, searchHits, type Hit } from '../searchModel'

// ISSUE-114: one search over what the platform serves; every word must match, an exact id comes first.
const index: Hit[] = [
  { kind: 'page', id: 'work/CI', title: 'Work · CI', detail: 'Build and release', href: '#work?section=ci' },
  { kind: 'law', id: 'LAW-6', title: 'LAW-6 能撤就不批', href: '#command?section=laws&law=91' },
  { kind: 'law', id: 'LAW-16', title: 'LAW-16 something', href: '#command?section=laws&law=101' },
  { kind: 'namespace', id: 'finance-prod', title: 'finance-prod', detail: 'owned by payload', href: '#infrastructure?section=cluster' },
]
it('matches every word, puts the exact id first and groups by kind', () => {
  expect(searchHits(index, 'law-6').map(h => h.id)).toEqual(['LAW-6'])
  expect(searchHits(index, 'law').map(h => h.id)).toEqual(['LAW-6', 'LAW-16'])
  expect(searchHits(index, 'finance payload').map(h => h.id)).toEqual(['finance-prod'])
  expect(searchHits(index, '  ')).toEqual([])
  expect(byKind(searchHits(index, 'a')).map(([k]) => k)).toEqual(['page', 'law', 'namespace'])
})

// 2026-12-05, 10-cockpit/I93: the map answers for domains, tasks, contract entries, seats and the UI registry; a hit
// links only where the map gives a url (a domain to its place on the map); the rest are said, not linked.
it('takes the map hits: contract forms are contract entries, links only where there is a url', () => {
  const domainHref = (id: string) => `#loop-map?domain=${id}`
  const d = fromMap({ kind: 'domain', id: 'plan', title: 'Plan', domain: 'plan', text: 'the ledger' }, domainHref)
  expect(d).toEqual({ kind: 'domain', id: 'plan', title: 'Plan', detail: 'the ledger', href: '#loop-map?domain=plan' })
  const c = fromMap({ kind: 'request_response', id: 'GET /api/v1/plan/view', domain: 'plan' }, domainHref)
  expect(c.kind).toBe('contract')
  expect(c.href).toBeUndefined()
  expect(c.detail).toBe('request_response · plan')
  expect(fromMap({ kind: 'seat', id: '10-cockpit', domain: 'cockpit' }, domainHref)).toMatchObject({ kind: 'line', title: '10-cockpit' })
  expect(fromMap({ kind: 'block', id: 'plan-goal', title: 'Goal', url: '#plan?b=plan-goal' }, domainHref).href).toBe('#plan?b=plan-goal')
  expect(byKind([c, d]).map(([k]) => k)).toEqual(['domain', 'contract'])
})
