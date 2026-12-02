import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ReleaseLanesSection, type ReleaseLanesProps } from '@/pages/shell/releases/ReleaseLanesSection'
import { LongIds } from '@/pages/shell/releases/LongIds'
import { shortenIds } from '@/pages/shell/releases/longIdModel'
import { releaseWindowView } from '@/pages/shell/releases/releaseView'

// 2026-12-02: on a phone the lanes took 1250px with every line open and a 71-character image digest wrapped over
// three lines; each line is now one row that opens in place (a degraded one starts open), and long ids show 12
// characters with the full value on hover and a copy button.

const NOW = Date.parse('2026-11-01T06:00:00Z')
const P = 'abcd1234567890abcd1234567890abcd12345678'
const DIGEST = `sha256:${'0b8e7e2c'.repeat(8)}`
const rule = (lane: string, env: string, deploys: boolean, pipeline?: string) => ({ match: { pipeline }, lane, env, deploys })
const run = (name: string, pipeline: string, reason: string, start: string, end?: string) => ({
  name, namespace: 'cicd', pipeline, revision: P, status: reason === 'Succeeded' ? 'True' : 'False', reason, start_time: start, completion_time: end,
})
const record = (runName: string, pipeline: string, lane: string, env: string, at: string) => ({
  run: runName, pipeline, lane, env, deploys: true, started_at: at, completed_at: at, recorded_at: at, repos: { 'bifrost-platform': { sha: P, source: 'result' } },
})

function props(over: Partial<ReleaseLanesProps> = {}): ReleaseLanesProps {
  return {
    now: NOW, hasToken: false, approvals: [], narrow: true,
    window: releaseWindowView({ hasToken: false, isLoading: false, error: null, data: undefined, now: NOW }),
    records: { data: [record('stg-1', 'bifrost-deliver-platform', 'platform', 'stg', '2026-11-01T03:00:00Z')], error: null },
    rules: { data: [rule('platform', 'stg', true, 'bifrost-deliver-platform'), rule('platform', 'prod', true, 'bifrost-deliver-platform-prod'), rule('market-data', 'image', false, 'bifrost-build-market-data')], error: null },
    pipelines: { data: [{ name: 'bifrost-deliver-platform', namespace: 'cicd', repos: ['bifrost-platform'], revision_repo: 'bifrost-platform' }], error: null },
    runs: { 'bifrost-deliver-platform': { data: [run('stg-2', 'bifrost-deliver-platform', 'Failed', '2026-11-01T04:00:00Z', '2026-11-01T04:30:00Z')], error: null }, 'bifrost-deliver-platform-prod': { data: [], error: null } },
    images: { data: [{ lane: 'market-data', env: 'stg', absent: true, text: 'No STG' }, { lane: 'market-data', env: 'prod', text: `ib-gateway ${DIGEST}` }], error: null },
    ...over,
  }
}

describe('Releases on a phone', () => {
  it('draws each line as one row; a degraded line starts open, another opens on a tap', () => {
    render(<ReleaseLanesSection {...props()} />)
    const platform = document.querySelector('[data-lane="platform"]') as HTMLElement
    const market = document.querySelector('[data-lane="market-data"]') as HTMLElement
    // A newer STG run failed after the shown delivery: degraded, open.
    expect(platform.getAttribute('data-open')).toBe('yes')
    expect(platform.textContent).toContain('it may have rolled out')
    // The image line reads ok: one row, its states in short, the digest cut to 12 characters.
    expect(market.getAttribute('data-open')).toBe('no')
    const row = within(market).getByRole('button', { expanded: false })
    expect(row.textContent).toContain(`PROD ib-gateway ${DIGEST.slice(0, 12)}…`)
    expect(row.textContent).not.toContain(DIGEST)
    fireEvent.click(row)
    expect(market.getAttribute('data-open')).toBe('yes')
    expect(within(market).getByTitle(DIGEST)).toBeTruthy()
    expect(within(market).getByRole('button', { name: `Copy ${DIGEST}` })).toBeTruthy()
  })

  // Same day, PROD at 390: the lanes drew before the run lists were read, so the platform line started closed and
  // stayed closed after its failed run arrived. A degraded line opens when the read that shows it arrives.
  it('opens a line that turns degraded once its runs are read', () => {
    const { rerender } = render(<ReleaseLanesSection {...props({ runs: {} })} />)
    expect(document.querySelector('[data-lane="platform"]')?.getAttribute('data-open')).toBe('no')
    rerender(<ReleaseLanesSection {...props()} />)
    expect(document.querySelector('[data-lane="platform"]')?.getAttribute('data-open')).toBe('yes')
  })

  it('says only "not read" for the window without a viewer token; the page answer says why once', () => {
    render(<ReleaseLanesSection {...props()} />)
    const window = screen.getByTestId('release-lanes-window')
    expect(window.textContent).toContain('not read')
    expect(window.textContent).not.toContain('viewer token')
  })

  it('cuts a long id to 12 characters with the whole value kept for hover and copy', () => {
    expect(shortenIds(`a ${P} b ${DIGEST}`)).toBe(`a ${P.slice(0, 12)}… b ${DIGEST.slice(0, 12)}…`)
    render(<p data-testid="ids"><LongIds text={`build ${P}`} /></p>)
    const ids = screen.getByTestId('ids')
    expect(within(ids).getByTitle(P).textContent).toBe(`${P.slice(0, 12)}…`)
    expect(within(ids).getByRole('button', { name: `Copy ${P}` })).toBeTruthy()
  })
})
