import { expect, it } from 'vitest'
import { byKind, searchHits, type Hit } from '../searchModel'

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
