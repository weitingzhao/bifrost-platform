import { describe, expect, it } from 'vitest'
import { plainReason } from '../briefCells'
import { briefDigest, buildBlocks } from '../briefModel'
import { parseBriefHash } from '../briefSpec'

// CI page on PROD, 2026-12-05 (10-cockpit/I21, task m_01M92KYZ6M): a failed ci-queue read printed its whole Prometheus
// query address as a note under the table. The page says what failed in one plain line; the raw error is behind the i
// and whole in the text face.

const RAW = 'prometheus query: Get "http://kube-prometheus-stack-prometheus.monitoring.svc.cluster.local:9090/api/v1/query?query=histogram_quantile%280.5%2C+sum+by+%28le%2C+pipeline%29%28rate%28tekton_pipelines_controller_pipelinerun_duration_seconds_bucket%5B7d%5D%29%29%29&time=1796457600": context deadline exceeded'

describe('plain reason', () => {
  it('keeps a short plain reason as it is', () => {
    expect(plainReason('no queue reading in the window')).toEqual({ text: 'no queue reading in the window' })
  })

  it('turns a raw source error into what failed and how, the raw beside it', () => {
    expect(plainReason(RAW)).toEqual({ text: 'Prometheus could not be read (timed out)', raw: RAW })
    expect(plainReason('upstream: <html><body>502</body></html> status 502').text).toBe('the source could not be read (HTTP 502)')
  })

  it('puts the raw error in details, not in the notes, for ci-queue', () => {
    const spec = parseBriefHash('#brief?b=ci-queue')
    const ev = { readings: [{ name: 'ci_queue_p50_seconds', labels: { pipeline: 'bifrost-ci-platform' }, value: null, status: 'error', note: RAW }] }
    const [b] = buildBlocks(spec, { evaluation: { ok: true, data: ev } } as never)
    expect(b.notes?.join('\n')).not.toMatch(/http|query=/)
    expect(b.notes?.some(n => n.endsWith('Prometheus could not be read (timed out)'))).toBe(true)
    expect(b.details).toEqual([RAW])
    expect(briefDigest('head', [b])).toContain(`detail: ${RAW}`)
  })
})
