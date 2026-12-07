import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MergeGraph } from '../MergeGraph'

// CI line m_01M97QKVJ4 (the CI report's merges as a git graph): a node a commit, a branch's hollow, its words a row
// beside the lanes, and +N under it pointing at Work → Lineage.
describe('MergeGraph', () => {
  it('draws a node and a row a commit, a branch hollow, and the rest as +N', () => {
    const { container } = render(<MergeGraph chart={{
      kind: 'graph', href: '#work?tab=lineage', more: 4,
      lanes: [{ key: 'p main', group: 0, branch: false, title: 'p · main' }, { key: 'p b', group: 0, branch: true, title: 'p · b (open)' }],
      rows: [{ lane: 0, text: 'merged one', repo: 'platform', aside: '2h', title: 't1' }, { lane: 1, text: 'open one', repo: 'platform', aside: '1d', title: 't2' }],
    }} />)
    const nodes = container.querySelectorAll('circle')
    expect(nodes).toHaveLength(2)
    expect(nodes[1].getAttribute('fill')).toBe('var(--card)')
    expect(screen.getByText('open one')).toBeTruthy()
    expect(screen.getByText('+4 more in Work → Lineage').getAttribute('href')).toBe('#work?tab=lineage')
  })
})
