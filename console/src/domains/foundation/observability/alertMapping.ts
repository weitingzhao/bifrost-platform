import type { MappedAlert } from './types'

/** Host identity for elastic standby matching (node name and/or InternalIP). */
export type StandbyNodeRef = {
  name: string
  internalIp?: string
}

const K3S_UNSCRAPED_CONTROL_PLANE =
  /^(KubeControllerManagerDown|KubeSchedulerDown|KubeProxyDown)$/i

const K3S_COMPONENT_VERSION_SKEW = /^KubeVersionMismatch$/i

function annotationBlob(alert: MappedAlert): string {
  return `${alert.summary} ${alert.annotations.description ?? ''} ${alert.annotations.message ?? ''}`
}

/** True when this alert is expected kube-prometheus/k3s catalog noise. */
function isExpectedNeutralAlert(alert: MappedAlert): boolean {
  if (alert.standbyNeutral) return false
  if (K3S_UNSCRAPED_CONTROL_PLANE.test(alert.name)) {
    return /disappeared from Prometheus target discovery/i.test(annotationBlob(alert))
  }
  return K3S_COMPONENT_VERSION_SKEW.test(alert.name)
}

/** Annotate k3s / kube-prometheus expected-off catalog noise. */
export function annotateExpectedNeutralAlerts(alerts: MappedAlert[]): MappedAlert[] {
  return alerts.map(a => {
    if (!isExpectedNeutralAlert(a)) return a
    return { ...a, expectedNeutral: true }
  })
}
