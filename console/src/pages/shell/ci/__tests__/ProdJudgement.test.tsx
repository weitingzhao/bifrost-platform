import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { fetchProdJudgements } from '@/api/prodJudgements'
import { ProdJudgement } from '../ProdJudgement'

vi.mock('@/api/prodJudgements', () => ({ fetchProdJudgements: vi.fn() }))
afterEach(() => { cleanup(); vi.resetAllMocks() })

const show = (repo = 'bifrost-platform') => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ProdJudgement repo={repo} /></QueryClientProvider>)

// Origin: 2026-11-22, LAW-8: the PROD loop held releases for hours and its reasons were only in a pod's log;
// the page shows the newest judgement, each failing condition with its reason.
it('shows why PROD is held, condition by condition', async () => {
  vi.mocked(fetchProdJudgements).mockResolvedValue({ mode: 'on', judgements: [{ at: '2026-11-22T05:03:34Z', repo: 'bifrost-platform', result: 'wait',
    record: { verdict: 'wait: spaced, in_hours', from: 'abe26b2b'.padEnd(40, '0'), commits: 15, failing: ['spaced', 'in_hours'],
      reasons: { spaced: 'the last prod delivery finished 910s ago, of 1200s' } } }] })
  show()
  expect(await screen.findByText('PROD waits: too soon after the last PROD delivery; outside release hours')).toBeInTheDocument()
  expect(screen.getByTestId('ci-prod-failing-spaced')).toHaveTextContent('910s ago, of 1200s')
  expect(screen.getByTestId('ci-prod-failing-in_hours')).toBeInTheDocument()
})

// Origin: the same: this page's rule, a read that failed is said and never drawn as none.
it('says when the read failed', async () => {
  vi.mocked(fetchProdJudgements).mockRejectedValue(new Error('down'))
  show()
  expect(await screen.findByRole('alert')).toHaveTextContent('could not be read')
  expect(screen.queryByTestId('ci-prod-judgement-none')).toBeNull()
})

// Origin: the same: the control of the two above, no judgement is shown as none.
it('says none when there is no judgement', async () => {
  vi.mocked(fetchProdJudgements).mockResolvedValue({ mode: 'on', judgements: [] })
  show()
  expect(await screen.findByTestId('ci-prod-judgement-none')).toBeInTheDocument()
})

// 2026-12-02, PROD at 375 (finding 2): "PROD wait: differs_from_prod … d160117c → d160117c · 0 commits" read as a
// contradictory hold and counted as a degraded cause. differs_from_prod failing means PROD already runs the candidate
// (headrelease prod_shadow.go; the platform's own readings count it as nothing held): the card says so, as ok.
it('says PROD is up to date when it already runs the candidate, not that it waits', async () => {
  vi.mocked(fetchProdJudgements).mockResolvedValue({ mode: 'on', judgements: [{ at: '2026-12-02T18:00:00Z', repo: 'bifrost-platform', result: 'wait',
    record: { verdict: 'wait: differs_from_prod', from: 'd160117c'.padEnd(40, '0'), to: 'd160117c'.padEnd(40, '0'), commits: 0, failing: ['differs_from_prod'],
      reasons: { differs_from_prod: 'prod runs d160117c already' } } }] })
  show()
  expect(await screen.findByText('PROD is up to date: it already runs d160117c; nothing to release')).toBeInTheDocument()
  expect(screen.queryByTestId('ci-prod-failing-differs_from_prod')).toBeNull()
  expect(screen.getByTestId('ci-prod-judgement')).not.toHaveClass('border-l-4')
  // Review of fix 2: the loop's facts (when, PROD from → to, 0 commits) are not on the face; they open on a tap.
  expect(screen.getByText('When it was judged').closest('details')).not.toHaveAttribute('open')
})

// 2026-12-02, hardcoded item 16 / platform 83a9ca5b: each judgement records the repository it judged. The card was shown
// only for bifrost-platform (a name written here); it now shows, for the repository on screen, that repository's own.
it('shows only the judgements of the repository on screen', async () => {
  vi.mocked(fetchProdJudgements).mockResolvedValue({ mode: 'on', judgements: [
    { at: '2026-12-02T10:00:00Z', repo: 'bifrost-trade-api', result: 'released', record: { run: 'deliver-prod-9' } },
    { at: '2026-12-02T09:00:00Z', repo: 'bifrost-platform', result: 'wait', record: { verdict: 'wait: spaced' } },
  ] })
  show('bifrost-platform')
  expect(await screen.findByText('PROD wait: spaced')).toBeInTheDocument()
  expect(screen.queryByText(/deliver-prod-9/)).toBeNull()
})

// The same: older records say repo "" and are attributed to no repository; when they are all there is, it says so.
it('says the repo was not recorded when only older judgements are in the window', async () => {
  vi.mocked(fetchProdJudgements).mockResolvedValue({ mode: 'on', judgements: [
    { at: '2026-12-01T09:00:00Z', repo: '', result: 'wait', record: { verdict: 'wait: spaced' } },
  ] })
  show('bifrost-platform')
  expect(await screen.findByTestId('ci-prod-judgement-none')).toHaveTextContent('no judgement recorded for bifrost-platform; 1 older judgement in the window does not record the repo')
  expect(screen.queryByText('PROD wait: spaced')).toBeNull()
})
