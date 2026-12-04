import { OpsVerdictStrip } from '@/components/layout/OpsVerdictStrip'
import { LIGHTS_ONLY, useDomainStatusObservation } from '@/domains/foundation/observation-access'
import { domainVerdict } from './domainVerdict'
import { TAG_VARIANT, type StatusWord } from '@/lib/shell/stateWords'

const LAMP: Record<StatusWord, 'ok' | 'degraded' | 'fail' | 'unknown'> = {
  ok: 'ok', warn: 'degraded', fail: 'fail', boundary: 'unknown', unknown: 'unknown', pending: 'unknown', info: 'unknown',
}

export function DomainVerdictStrip({ title, domain }: { title: string; domain: string }) {
  // The strip reads each domain's four lights only.
  const q = useDomainStatusObservation(LIGHTS_ONLY)
  const error = q.error ? (q.error instanceof Error ? q.error.message : 'request failed') : null
  const v = domainVerdict(title, domain, q.data?.domains, error)
  // A domain the map keeps no lights for has no verdict to lead with: the strip would only say so, above the page's
  // own content. It shows again once the map lights the domain, or when the lights cannot be read.
  if (error == null && q.data?.domains && !q.data.domains.some(r => r.id === domain)) return null
  return (
    <OpsVerdictStrip
      compact
      title={title.toUpperCase()}
      ariaLabel={`${title} verdict`}
      lamp={LAMP[v.word]}
      tagLabel={v.word === 'pending' ? '…' : v.word}
      tagVariant={TAG_VARIANT[v.word]}
      summary={v.sentence}
    />
  )
}
