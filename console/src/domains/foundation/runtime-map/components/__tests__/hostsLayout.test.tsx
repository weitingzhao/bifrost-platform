import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { MatrixResponse, TopologyNode, TopologyResponse } from '@/api/matrixTypes'
import { buildGapOverview } from '@/domains/foundation/runtime-map/lib/gapAnalysis'
import { HostList } from '../HostList'
import { RuntimeHealthStrip } from '../RuntimeHealthStrip'

// 2026-12-02 (layout rules v0, Hosts): the verdict strip's words were ok/fail/degraded in a raised card and its
// failing probe hid behind a small link; on a phone the map squeezed each host to about 50px, one letter a line.

const node = (id: string, row: number, col: number, over: Partial<TopologyNode> = {}): TopologyNode => ({
  id, label: id, host: `10.0.0.${row}${col}`, group: 'linux', compose_roles: ['compose'], k3s_roles: [], in_k3s_cluster: false,
  grid: { row, col }, status: 'ok', detail: '', matrix_services: [], ...over,
})
const topology = (nodes: TopologyNode[]): TopologyResponse => ({ label: 'Production', deployment_phase: 'compose', nodes, edges: [] } as unknown as TopologyResponse)
const target = (id: string, reachability: 'ok' | 'fail' | 'unknown', detail = '') => ({ id, category: 'trade', reachability, auth: 'ok' as const, authorization_level: '', detail })
const matrix = (targets: ReturnType<typeof target>[]): MatrixResponse => ({ environment: 'prod', label: 'Production', generated_at: '2026-12-02T19:00:00Z', targets } as unknown as MatrixResponse)

describe('Hosts answer', () => {
  it('says the failing probes in the four words, each a cause that selects the probe or a host it runs on', () => {
    const onSelectTarget = vi.fn(), onSelectNode = vi.fn()
    const t = topology([node('mini-pc-a', 0, 0, { matrix_services: [{ id: 'api-docs', reachability: 'fail' } as unknown as TopologyNode['matrix_services'][number]] })])
    render(<RuntimeHealthStrip topology={t} matrix={matrix([target('api-docs', 'fail', 'HTTP 502'), target('api-ops', 'ok')])} onSelectTarget={onSelectTarget} onSelectNode={onSelectNode} />)
    const answer = screen.getByTestId('runtime-map-verdict')
    expect(within(answer).getByRole('heading', { level: 2 })).toHaveTextContent('1 of 2 probes failing')
    expect(answer.querySelector('[data-sr-chip]')?.getAttribute('data-sr-tone')).toBe('failing')
    const causes = within(answer).getByRole('list', { name: 'Causes' })
    expect(causes).toHaveTextContent('HTTP 502')
    fireEvent.click(within(causes).getByRole('button', { name: 'api-docs' }))
    expect(onSelectTarget).toHaveBeenCalledWith('api-docs')
    fireEvent.click(within(causes).getByRole('button', { name: 'mini-pc-a' }))
    expect(onSelectNode).toHaveBeenCalledWith('mini-pc-a')
  })

  it('does not call probes that were not read an answer', () => {
    render(<RuntimeHealthStrip topology={topology([])} matrix={matrix([target('a', 'ok'), target('b', 'unknown')])} onSelectTarget={() => {}} onSelectNode={() => {}} />)
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('1 of 2 probes answer, 1 not read')    // 2026-12-02 (Hosts review): with 3 probes not read the answer chip was ok; a probe not read is not ok.
    const tone = screen.getByTestId('runtime-map-verdict').querySelector('[data-sr-chip]')?.getAttribute('data-sr-tone')
    expect(tone).toBe('unknown')
  })

  it('says ok only when every probe answered', () => {
    render(<RuntimeHealthStrip topology={topology([])} matrix={matrix([target('a', 'ok'), target('b', 'ok')])} onSelectTarget={() => {}} onSelectNode={() => {}} />)
    expect(screen.getByTestId('runtime-map-verdict').querySelector('[data-sr-chip]')?.getAttribute('data-sr-tone')).toBe('ok')
  })
})

describe('Hosts on a phone', () => {
  // 2026-12-02 coordinator review of fix3 at 390: "mini-pc-c (ubt-k3s…" and "192.168.1…" were cut by truncate; the
  // name and sub-line wrap and the address is one unbroken piece.
  it('wraps the name and the sub-line and shows the whole address', () => {
    const t = topology([node('mini-pc-c (ubt-k3s-agent-long-name)', 0, 0, { host: '192.168.10.123' })])
    render(<HostList data={t} roleView="compose" gapOverview={buildGapOverview(t, undefined, 'compose')} selectedNodeId={null}
      highlightNodeIds={new Set()} highlightChipIds={new Set()} onSelectNode={() => {}} />)
    const row = screen.getByRole('button', { expanded: false })
    expect(row.querySelector('.truncate')).toBeNull()
    expect(row.querySelector('[data-host-address]')).toHaveTextContent(/^192\.168\.10\.123$/)
    expect(row.querySelector('[data-host-address]')?.className).toMatch(/\bwhitespace-nowrap\b/)
  })

  it('lists the hosts in topology order as 44px rows; a tap selects the host and the selected one opens', () => {
    const onSelectNode = vi.fn()
    const t = topology([node('b', 1, 0), node('a', 0, 1), node('c', 0, 0, { status: 'fail' })])
    const props = { data: t, roleView: 'compose' as const, gapOverview: buildGapOverview(t, undefined, 'compose'), highlightNodeIds: new Set<string>(), highlightChipIds: new Set<string>(), onSelectNode }
    const { rerender } = render(<HostList {...props} selectedNodeId={null} />)
    const rows = screen.getAllByRole('button', { expanded: false })
    expect(rows.map(r => r.textContent?.slice(0, 1))).toEqual(['c', 'a', 'b'])
    for (const row of rows) expect(row.className).toMatch(/\bmin-h-11\b/)
    expect(within(rows[0]).getByRole('img', { name: 'failing' })).toBeTruthy()
    fireEvent.click(rows[1])
    expect(onSelectNode).toHaveBeenCalledWith('a')
    rerender(<HostList {...props} selectedNodeId="a" />)
    expect(document.querySelector('[data-host="a"]')?.getAttribute('data-open')).toBe('yes')
  })
})
