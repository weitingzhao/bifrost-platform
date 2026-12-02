import { describe, expect, it } from 'vitest'
import { annotateExpectedNeutralAlerts } from '@/domains/foundation/observability/alertMapping'
import type { MappedAlert } from '@/domains/foundation/observability/types'

const alert = (name: string, summary: string): MappedAlert => ({
  id: name, name, state: 'firing', severity: 'critical', domain: null, mapped: false, env: 'shared', summary,
  labels: { alertname: name }, annotations: { summary },
})

// k3s embeds the control plane, so kube-prometheus reports its scrape targets as gone; the Owner view lists these
// apart (expectedNeutral) rather than as findings. Kept from the retired Observability page's alert-mapping tests.
describe('expected-neutral alerts', () => {
  it('marks k3s unscraped control-plane *Down and version skew, and nothing else', () => {
    const [down, skew, other, noDiscovery] = annotateExpectedNeutralAlerts([
      alert('KubeControllerManagerDown', 'Target disappeared from Prometheus target discovery.'),
      alert('KubeVersionMismatch', 'Different semantic versions of Kubernetes components running.'),
      alert('TargetDown', 'Target disappeared from Prometheus target discovery.'),
      alert('KubeSchedulerDown', 'scheduler crashed'),
    ])
    expect(down.expectedNeutral).toBe(true)
    expect(skew.expectedNeutral).toBe(true)
    expect(other.expectedNeutral).toBeUndefined()
    expect(noDiscovery.expectedNeutral).toBeUndefined()
  })
})
