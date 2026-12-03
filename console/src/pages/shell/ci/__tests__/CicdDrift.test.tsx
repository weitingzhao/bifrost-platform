import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { fetchCicdDrift, type CicdDriftRecord } from '@/api/cicdDrift'
import { CicdDrift } from '../CicdDrift'

vi.mock('@/api/cicdDrift', () => ({ fetchCicdDrift: vi.fn() }))
afterEach(() => { cleanup(); vi.resetAllMocks() })

const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CicdDrift /></QueryClientProvider>)
const at = new Date(0).toISOString()
const base: CicdDriftRecord = { infra_commit: 'a'.repeat(40), read_at: at, compared: 40, differ_count: 0, not_live_count: 0, differ: [], not_live: [],
  policy: { read: true, same: true }, policy_same: true }

// Origin: TD-616: ConfigMap bifrost-actuation-policy fell behind the platform's copy, every apply of a flex-query fix
// was refused, and the drift record that had seen it since 12-01 was on no page. The card names what differs.
it('names the policy and each object that differ from infra main', async () => {
  vi.mocked(fetchCicdDrift).mockResolvedValue({ recorded: true, every: '30m0s', at, record: { ...base, policy: { read: true, same: false }, policy_same: false,
    differ_count: 1, differ: [{ kind: 'Pipeline', name: 'bifrost-deliver-platform-prod', file: 'k8s/cicd/tekton/pipeline-deliver-platform-prod.yaml', paths: ['spec.tasks[2]'] }],
    not_live_count: 1, not_live: [{ kind: 'Pipeline', name: 'bifrost-build-operator-plane', file: 'k8s/cicd/tekton/pipeline-build-operator-plane.yaml' }] } })
  show()
  expect(await screen.findByText('cicd differs from infra main: 3')).toBeInTheDocument()
  const card = screen.getByTestId('ci-cicd-drift')
  expect(card).toHaveTextContent('ConfigMap bifrost-actuation-policy differs')
  expect(card).toHaveTextContent('Pipeline bifrost-deliver-platform-prod differs from k8s/cicd/tekton/pipeline-deliver-platform-prod.yaml: spec.tasks[2]')
  expect(card).toHaveTextContent('bifrost-build-operator-plane is in k8s/cicd/tekton/pipeline-build-operator-plane.yaml but not in the cluster')
})

// Origin: the control of the case above: nothing differs, one quiet line.
it('says in step when nothing differs', async () => {
  vi.mocked(fetchCicdDrift).mockResolvedValue({ recorded: true, every: '30m0s', at, record: base })
  show()
  expect(await screen.findByTestId('ci-cicd-drift-same')).toBeInTheDocument()
  expect(screen.queryByTestId('ci-cicd-drift')).toBeNull()
})

// Origin: the same: a read that failed is said and never drawn as in step.
it('says when the read failed', async () => {
  vi.mocked(fetchCicdDrift).mockRejectedValue(new Error('down'))
  show()
  expect(await screen.findByRole('alert')).toHaveTextContent('could not be read')
  expect(screen.queryByTestId('ci-cicd-drift-same')).toBeNull()
})
