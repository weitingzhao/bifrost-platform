import { describe, expect, it } from 'vitest'
import {
  annotateExpectedNeutralAlerts,
  annotateStandbyAlerts,
  isElasticStandbyAlert,
  mapAlert,
  verdictAffectingAlerts,
} from '@/domains/foundation/observability/alertMapping'

// The alert mapping the Owner view still reads (shell/owner ownerModel, standbyEvidence); moved out of the retired
// Observability page's view-model tests (决定 2026-12-02, 写死清账第 8 条) and kept until that reader moves off it.
describe('alert mapping', () => {
  it('unmapped does not affect verdict', () => {
    const unmapped = mapAlert(
      {
        labels: { alertname: 'TotallyUnknownCustomAlert' },
        annotations: { summary: 'noise' },
        state: 'firing',
      },
      0,
    )
    expect(unmapped.mapped).toBe(false)
    expect(verdictAffectingAlerts([unmapped])).toHaveLength(0)

    const mapped = mapAlert(
      {
        labels: { alertname: 'TargetDown', severity: 'critical', namespace: 'monitoring' },
        annotations: { summary: 'scrape down' },
        state: 'firing',
      },
      1,
    )
    expect(mapped.mapped).toBe(true)
    expect(mapped.domain).toBe('rocket')
    expect(verdictAffectingAlerts([mapped])).toHaveLength(1)
  })

  it('label severity overrides rule severity', () => {
    // TargetDown rule defaults to critical, but the Prometheus label is ground truth.
    const warn = mapAlert(
      {
        labels: { alertname: 'TargetDown', severity: 'warning', namespace: 'monitoring' },
        state: 'firing',
      },
      0,
    )
    expect(warn.severity).toBe('warning')
    expect(warn.domain).toBe('rocket')
    expect(warn.mapped).toBe(true)

    // No severity label → rule severity is the fallback.
    const fallback = mapAlert(
      {
        labels: { alertname: 'TargetDown', namespace: 'monitoring' },
        state: 'firing',
      },
      1,
    )
    expect(fallback.severity).toBe('critical')

    // Label severity info is mapped (identity known) but never verdict-affecting.
    const info = mapAlert(
      {
        labels: { alertname: 'TargetDown', severity: 'info', namespace: 'monitoring' },
        state: 'firing',
      },
      2,
    )
    expect(info.severity).toBe('info')
    expect(info.mapped).toBe(true)
    expect(verdictAffectingAlerts([warn, fallback, info])).toHaveLength(2)
  })

  it('satellite namespace + Http5xx', () => {
    const a = mapAlert(
      {
        labels: { alertname: 'Http5xxHigh', namespace: 'bifrost-stg', severity: 'critical' },
        state: 'firing',
        active_at: '2026-07-21T12:00:00Z',
      },
      0,
    )
    expect(a.domain).toBe('satellite')
    expect(a.env).toBe('stg')
    expect(a.severity).toBe('critical')
  })

  it('elastic standby NotReady is standbyNeutral and excluded from verdict/attention', () => {
    const standby = [{ name: 'gpu-server', internalIp: '192.168.10.60' }]
    const standbyAlert = mapAlert(
      {
        labels: {
          alertname: 'KubeNodeNotReady',
          severity: 'warning',
          node: 'gpu-server',
        },
        annotations: { summary: 'gpu-server NotReady' },
        state: 'firing',
      },
      0,
    )
    expect(isElasticStandbyAlert(standbyAlert, standby)).toBe(true)
    const annotated = annotateStandbyAlerts([standbyAlert], standby)
    expect(annotated[0].standbyNeutral).toBe(true)
    expect(verdictAffectingAlerts(annotated)).toHaveLength(0)
  })

  it('non-standby NotReady still affects verdict', () => {
    const standby = [{ name: 'gpu-server', internalIp: '192.168.10.60' }]
    const coreAlert = mapAlert(
      {
        labels: {
          alertname: 'KubeNodeNotReady',
          severity: 'warning',
          node: 'ubt-k3s-01',
        },
        annotations: { summary: 'core NotReady' },
        state: 'firing',
      },
      0,
    )
    expect(isElasticStandbyAlert(coreAlert, standby)).toBe(false)
    const annotated = annotateStandbyAlerts([coreAlert], standby)
    expect(annotated[0].standbyNeutral).toBeFalsy()
    expect(verdictAffectingAlerts(annotated)).toHaveLength(1)
  })

  it('standby node-exporter TargetDown is neutralized', () => {
    const standby = [{ name: 'gpu-server', internalIp: '192.168.10.60' }]
    const td = mapAlert(
      {
        labels: {
          alertname: 'TargetDown',
          severity: 'critical',
          job: 'node-exporter',
          instance: '192.168.10.60:9100',
        },
        state: 'firing',
      },
      0,
    )
    expect(isElasticStandbyAlert(td, standby)).toBe(true)
  })

  it('aggregate TargetDown (no instance) neutralized when down scrapes are standby-only', () => {
    const standby = [{ name: 'gpu-server', internalIp: '192.168.10.60' }]
    const td = mapAlert(
      {
        labels: {
          alertname: 'TargetDown',
          severity: 'warning',
          job: 'node-exporter',
          namespace: 'monitoring',
          service: 'kube-prometheus-stack-prometheus-node-exporter',
        },
        annotations: {
          description: '16.67% of the node-exporter targets in monitoring namespace are down.',
        },
        state: 'firing',
      },
      0,
    )
    expect(
      isElasticStandbyAlert(td, standby, [
        { job: 'node-exporter', instance: '192.168.10.60:9100', health: 'down' },
      ]),
    ).toBe(true)
    // Without targets, job match + standby presence still neutralizes aggregate.
    expect(isElasticStandbyAlert(td, standby)).toBe(true)
  })

  it('standby DaemonSet/Pod alerts without node label are neutralized', () => {
    const standby = [{ name: 'gpu-server', internalIp: '192.168.10.60' }]
    const ds = mapAlert(
      {
        labels: {
          alertname: 'KubeDaemonSetRolloutStuck',
          severity: 'warning',
          namespace: 'monitoring',
          daemonset: 'promtail',
        },
        state: 'firing',
      },
      0,
    )
    const pod = mapAlert(
      {
        labels: {
          alertname: 'KubePodNotReady',
          severity: 'warning',
          namespace: 'monitoring',
          pod: 'kube-prometheus-stack-prometheus-node-exporter-762jz',
        },
        state: 'firing',
      },
      0,
    )
    expect(isElasticStandbyAlert(ds, standby)).toBe(true)
    expect(isElasticStandbyAlert(pod, standby)).toBe(true)
    const annotated = annotateStandbyAlerts([ds, pod], standby)
    expect(verdictAffectingAlerts(annotated)).toHaveLength(0)
  })

  /**
   * Demand path: when ollama/minio want replicas, platform-api classifies the
   * node as elastic_mode=degraded (not standby). Observability only passes
   * elastic_mode===standby into standbyNodes — so the list is empty and
   * KubeNodeNotReady must remain Attention WARNING.
   */
  it('demand (empty standbyNodes / degraded node) does not neutralize gpu-server alerts', () => {
    const demandAlert = mapAlert(
      {
        labels: {
          alertname: 'KubeNodeNotReady',
          severity: 'warning',
          node: 'gpu-server',
        },
        annotations: { summary: 'gpu-server NotReady — compute needed' },
        state: 'firing',
      },
      0,
    )
    // No standby refs → FE must not suppress (mirrors elastic_mode=degraded).
    expect(isElasticStandbyAlert(demandAlert, [])).toBe(false)
    const annotated = annotateStandbyAlerts([demandAlert], [])
    expect(annotated[0].standbyNeutral).toBeFalsy()
    expect(verdictAffectingAlerts(annotated)).toHaveLength(1)
  })

  it('Watchdog / info alerts are mapped but never verdict-affecting', () => {
    const watchdog = mapAlert(
      {
        labels: { alertname: 'Watchdog', severity: 'none' },
        annotations: { summary: 'Alertmanager heartbeat' },
        state: 'firing',
      },
      0,
    )
    expect(watchdog.mapped).toBe(true)
    expect(watchdog.severity).toBe('info')
    expect(watchdog.domain).toBe('rocket')
    expect(verdictAffectingAlerts([watchdog])).toHaveLength(0)
  })

  it('k3s unscraped control-plane *Down is expectedNeutral', () => {
    const down = mapAlert(
      {
        labels: { alertname: 'KubeControllerManagerDown', severity: 'critical', job: 'kube-controller-manager' },
        annotations: { summary: 'Target disappeared from Prometheus target discovery.' },
        state: 'firing',
      },
      0,
    )
    expect(down.mapped).toBe(true)
    expect(down.domain).toBe('rocket')
    const annotated = annotateExpectedNeutralAlerts([down])
    expect(annotated[0].expectedNeutral).toBe(true)
    expect(verdictAffectingAlerts(annotated)).toHaveLength(0)
  })

  it('KubeJobFailed maps to subcontractors and can affect verdict', () => {
    const job = mapAlert(
      {
        labels: {
          alertname: 'KubeJobFailed',
          severity: 'warning',
          namespace: 'plugin-market-data',
          job_name: 'market-data-stock-eod-29779050',
        },
        annotations: { summary: 'Job failed to complete.' },
        state: 'firing',
      },
      0,
    )
    expect(job.mapped).toBe(true)
    expect(job.domain).toBe('subcontractors')
    expect(verdictAffectingAlerts([job])).toHaveLength(1)
  })

  it('kube-system KubePodNotReady maps to rocket', () => {
    const pod = mapAlert(
      {
        labels: {
          alertname: 'KubePodNotReady',
          severity: 'warning',
          namespace: 'kube-system',
          pod: 'svclb-traefik-8df577f9-vc4rn',
        },
        state: 'firing',
      },
      0,
    )
    expect(pod.mapped).toBe(true)
    expect(pod.domain).toBe('rocket')
  })

})
