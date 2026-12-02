import type { SystemDomainId } from '@/lib/architecture/systemDomainCatalog'

/** The alert shape the Owner view builds from telemetry alerts (shell/owner ownerModel). */
export type ObservabilityEnvId = 'dev' | 'stg' | 'prod' | 'shared'

export type AlertSeverity = 'critical' | 'warning' | 'info' | 'unknown'

export type MappedAlert = {
  id: string
  name: string
  state: string
  severity: AlertSeverity
  domain: SystemDomainId | null
  /** null = unmapped — does not affect verdict until domain+severity mapped. */
  mapped: boolean
  env: ObservabilityEnvId
  summary: string
  activeAt?: string
  labels: Record<string, string>
  annotations: Record<string, string>
  /**
   * Elastic / WOL standby node alert — expected when no GPU/warehouse demand.
   * Neutral: never Attention WARNING and never degrades Rocket verdict.
   */
  standbyNeutral?: boolean
  /**
   * Catalog-expected noise that must not degrade a domain (k3s embedded
   * control-plane scrape gaps, kube-prometheus stock version-skew).
   * Listed in Alerts; never Attention / verdict-affecting. Not a mute.
   */
  expectedNeutral?: boolean
}
